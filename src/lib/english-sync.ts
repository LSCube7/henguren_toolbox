import { modes, selfAssessed, type Mode, type Grade, type Round, type LocalEnglish } from "./english-quiz.ts";
import catalog from "../assets/js/english/manifest.json" with { type: "json" };

// No free text, drafts or cursor can cross the device boundary. Position in the
// immutable event prefix plus round ID is the cross-device identity of an attempt.
type Attempt = [id: string, version: number, revision: number, time: number,
  grade: Grade, order: string, choice: number, blanks: string, hint: boolean];
type HistoryRound = { id: string; mode: Mode; events: Attempt[] };
export type EnglishHistory = { version: 1; rounds: HistoryRound[] };

export function englishCount(data?: EnglishHistory | LocalEnglish) {
  return data?.rounds.reduce((n, r) => n + ("events" in r ? r.events.length : r.responses.length), 0) ?? 0;
}

function packRound(round: Round): HistoryRound {
  const events = round.responses.map((r, i): Attempt => {
    const ref = round.refs[i];
    return [ref.id, ref.version, ref.revision, r.time, r.grade, ref.order?.join("") ?? "",
      r.choice ?? -1, r.correct?.map(Number).join("") ?? "", !!r.usedHint];
  });
  return { id: round.id, mode: round.mode, events };
}

export function englishHistory(local?: LocalEnglish): EnglishHistory {
  const rounds = local?.rounds.filter(r => r.responses.length).map(packRound) ?? [];
  return { version: 1, rounds: rounds.sort(compareId) };
}

function compareId(a: HistoryRound, b: HistoryRound) {
  return a.id < b.id ? -1 : a.id === b.id ? 0 : 1;
}

function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error("INVALID_ENGLISH");
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
const index: Record<string, number[]> = catalog.index;

function parseAttempt(raw: unknown, mode: Mode, strict: boolean): Attempt {
  valid(Array.isArray(raw) && raw.length === 9);
  const [id, version, revision, time, grade, order, choice, blanks, hint]: unknown[] = raw;
  valid(typeof id === "string" && /^[a-z][a-z0-9-]{1,88}-[0-9]+$/.test(id));
  valid(positive(version) && positive(revision) && positive(time) && time <= 8640000000000000);
  valid(grade === "yes" || grade === "maybe" || grade === "no");
  valid(typeof order === "string" && typeof choice === "number" && Number.isInteger(choice));
  valid(typeof blanks === "string" && typeof hint === "boolean");
  const pack = catalog.packs.find(p => p.id === id.split("-")[0]);
  if (pack && version === pack.version) {
    valid(index[id]?.[0] === revision && (index[id][1] & (1 << modes.indexOf(mode))));
  } else if (strict) {
    // Existing cloud snapshots may contain future or retired packs. New uploads
    // cannot invent a future version, but old submissions can still be retained.
    valid(pack && version < pack.version && Object.hasOwn(index, id));
  }
  if (mode === "choice") {
    valid(order.length === 4 && [...order].sort().join("") === "0123" && choice >= 0 && choice <= 3);
    valid(blanks === "" && grade === (choice === 0 ? "yes" : "no"));
  } else {
    valid(order === "" && choice === -1);
    if (selfAssessed(mode)) valid(!blanks);
    else {
      valid(/^[01]{1,64}$/.test(blanks) && grade === (blanks.includes("0") ? "no" : "yes"));
      if (mode === "multi") valid(blanks.length > 1);
      if (mode === "form" || mode === "spell") valid(blanks.length === 1);
    }
  }
  return [id, version, revision, time, grade, order, choice, blanks, hint];
}

export function parseEnglishHistory(value: unknown, strict = false): EnglishHistory {
  valid(value && typeof value === "object" && "version" in value && value.version === 1 &&
    "rounds" in value && Array.isArray(value.rounds));
  const seen = new Set<string>();
  let count = 0;
  const rounds = value.rounds.map((row: unknown): HistoryRound => {
    valid(row && typeof row === "object" && "id" in row && typeof row.id === "string" &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(row.id) && !seen.has(row.id));
    seen.add(row.id);
    valid("mode" in row && "events" in row && Array.isArray(row.events) && row.events.length);
    const mode = modes.find(m => m === row.mode);
    valid(mode);
    count += row.events.length;
    if (count > 50000) throw new Error("ENGLISH_TOO_LARGE");
    const events = row.events.map((v: unknown) => parseAttempt(v, mode, strict));
    valid(new Set(events.map(e => e[0])).size === events.length);
    return { id: row.id, mode, events };
  });
  return { version: 1, rounds: rounds.sort(compareId) };
}

function longer(a: HistoryRound, b: HistoryRound) {
  const [short, long] = a.events.length < b.events.length ? [a,b] : [b,a];
  if (a.mode !== b.mode || short.events.some((e,i) => JSON.stringify(e) !== JSON.stringify(long.events[i]))) {
    throw new Error("ENGLISH_CONFLICT");
  }
  return long;
}

export function mergeEnglishHistory(histories: EnglishHistory[]): EnglishHistory {
  const byId = new Map<string, HistoryRound>();
  for (const history of histories) for (const row of history.rounds) {
    const prior = byId.get(row.id);
    byId.set(row.id, prior ? longer(prior, row) : row);
  }
  const result: EnglishHistory = { version: 1, rounds: [...byId.values()].sort(compareId) };
  if (englishCount(result) > 50000) throw new Error("ENGLISH_TOO_LARGE");
  return result;
}

function restore(row: HistoryRound, prior?: Round): Round {
  // A remote round is a completed history fragment, never a new resumable session.
  const refs = row.events.map(([id,version,revision,,,order]) =>
    ({ id, version, revision, order: order ? [...order].map(Number) : undefined }));
  const responses = row.events.map((e,i) => prior?.responses[i] ?? ({
    time:e[3], grade:e[4], choice:e[6] < 0 ? undefined : e[6],
    correct:e[7] ? [...e[7]].map(c => c === "1") : undefined, usedHint:e[8]
  }));
  return { id:row.id, mode:row.mode, hints:false, cursor:refs.length, refs, responses };
}

export function mergeLocalEnglish(local: LocalEnglish | undefined, history: EnglishHistory): LocalEnglish {
  const byId = new Map(local?.rounds.map(r => [r.id,r]));
  let changedExisting = false;
  for (const row of history.rounds) {
    const prior = byId.get(row.id);
    if (prior) {
      longer(packRound(prior), row);
      if (prior.responses.length >= row.events.length) continue;
      if (prior.cursor < prior.refs.length) throw new Error("ENGLISH_CONFLICT");
      changedExisting = true;
    }
    byId.set(row.id, restore(row,prior));
  }
  return { serial:(local?.serial ?? 0) + Number(changedExisting), rounds:[...byId.values()] };
}

// Explicit guest transfer stays on this device. Retain private answers and cursors.
export function adoptEnglish(account?: LocalEnglish, guest?: LocalEnglish) {
  if (!guest?.rounds.length) return account;
  const byId = new Map(account?.rounds.map(r => [r.id,r]));
  for (const round of guest.rounds) {
    const prior = byId.get(round.id);
    if (prior) {
      longer(packRound(prior),packRound(round));
      const keepAccount = prior.responses.length > round.responses.length || prior.cursor < prior.refs.length;
      const base = keepAccount ? prior : round;
      const other = keepAccount ? round : prior;
      if (other.cursor < other.refs.length) throw new Error("ENGLISH_CONFLICT");
      const responses = base.responses.map((response,i) => {
        const input = other.responses[i]?.input;
        if (!input) return response;
        if (response.input && JSON.stringify(response.input) !== JSON.stringify(input)) {
          throw new Error("ENGLISH_CONFLICT");
        }
        return { ...response, input };
      });
      byId.set(round.id,{ ...base, responses });
    } else {
      byId.set(round.id,round);
    }
  }
  return { serial:(account?.serial ?? 0)+1, rounds:[...byId.values()] };
}
