import { attemptKey, pruneRounds } from "./english-records.ts";
import { modes, selfAssessed, unfinished, type Adjustment, type Mode, type Grade, type Round, type LocalEnglish } from "./english-quiz.ts";
import catalog from "../assets/js/english/manifest.json" with { type: "json" };

// Only the optional mastery adjustment is editable. Keep the original result
// verifiable, and never serialize typed answers, drafts or the resume cursor.
type Attempt = [id: string, version: number, revision: number, time: number,
  grade: Grade, order: string, choice: number, blanks: string, hint: boolean, adjustment?: Adjustment];
type HistoryRound = { id: string; mode: Mode; events: Attempt[]; partial?: true };
export type EnglishHistory = { version: 1; rounds: HistoryRound[]; deleted?: string[] };

export function englishCount(data?: EnglishHistory | LocalEnglish) {
  return data?.rounds.reduce((n, r) => n + ("events" in r ? r.events.length : r.responses.length), 0) ?? 0;
}

function packRound(round: Round): HistoryRound {
  const events = round.responses.map((r, i): Attempt => {
    const ref = round.refs[i];
    const event: Attempt = [ref.id, ref.version, ref.revision, r.time, r.grade, ref.order?.join("") ?? "",
      r.choice ?? -1, r.correct?.map(Number).join("") ?? "", !!r.usedHint];
    if (r.adjustment) event[9] = r.adjustment;
    return event;
  });
  return { id: round.id, mode: round.mode, events, ...(unfinished(round) ? { partial:true } : {}) };
}

export function englishHistory(local?: LocalEnglish): EnglishHistory {
  const rounds = local?.rounds.filter(r => r.responses.length).map(packRound) ?? [];
  return { version: 1, rounds: rounds.sort(compareId), ...(local?.deleted?.length ? { deleted:local.deleted } : {}) };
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
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const questionId = /^[a-z][a-z0-9-]{1,88}-[0-9]+$/;
const index: Record<string, number[]> = catalog.index;

function parseAttempt(raw: unknown, mode: Mode, strict: boolean): Attempt {
  valid(Array.isArray(raw) && (raw.length === 9 || raw.length === 10));
  const [id, version, revision, time, grade, order, choice, blanks, hint, adjustment]: unknown[] = raw;
  valid(typeof id === "string" && questionId.test(id));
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
  const event: Attempt = [id, version, revision, time, grade, order, choice, blanks, hint];
  if (raw.length === 10) {
    valid(Array.isArray(adjustment) && adjustment.length === 2);
    const [at, level]: unknown[] = adjustment;
    valid(positive(at) && at <= 8640000000000000 && (level === "yes" || level === "no" || level === "maybe"));
    event[9] = [at,level];
  }
  return event;
}

export function parseEnglishHistory(value: unknown, strict = false): EnglishHistory {
  valid(value && typeof value === "object" && "version" in value && value.version === 1 &&
    "rounds" in value && Array.isArray(value.rounds));
  const deleted = new Set<string>();
  if ("deleted" in value) {
    valid(Array.isArray(value.deleted));
    for (const key of value.deleted) {
      valid(typeof key === "string" && key.length <= 150);
      const parts = key.split("/");
      valid(uuid.test(parts[0]) && (parts.length === 1 || (parts.length === 2 && questionId.test(parts[1]))));
      deleted.add(key);
    }
  }
  const seen = new Set<string>();
  let count = deleted.size;
  if (count > 50000) throw new Error("ENGLISH_TOO_LARGE");
  const rounds = value.rounds.map((row: unknown): HistoryRound => {
    valid(row && typeof row === "object" && "id" in row && typeof row.id === "string" &&
      uuid.test(row.id) && !seen.has(row.id));
    seen.add(row.id);
    valid("mode" in row && "events" in row && Array.isArray(row.events) && row.events.length);
    const mode = modes.find(m => m === row.mode);
    valid(mode);
    count += row.events.length;
    if (count > 50000) throw new Error("ENGLISH_TOO_LARGE");
    const events = row.events.map((v: unknown) => parseAttempt(v, mode, strict));
    valid(new Set(events.map(e => e[0])).size === events.length);
    valid(!("partial" in row) || row.partial === true);
    return { id: row.id, mode, events, ...("partial" in row ? { partial:true } : {}) };
  });
  return mergeEnglishHistory([{ version:1, rounds, deleted:[...deleted] }]);
}

function mergeRound(a: HistoryRound, b: HistoryRound): HistoryRound {
  const [short,long] = a.events.length < b.events.length ? [a,b] : [b,a];
  if (a.mode !== b.mode) throw new Error("ENGLISH_CONFLICT");
  const events = long.events.map((event,i) => {
    const other = short.events[i];
    if (!other) return event;
    if (event.slice(0,9).some((field,j) => field !== other[j])) throw new Error("ENGLISH_CONFLICT");
    // Concurrent edits converge even if two devices report the same millisecond.
    const left = event[9], right = other[9];
    return right && (!left || right[0] > left[0] || (right[0] === left[0] && right[1] > left[1])) ? other : event;
  });
  const partial = long.partial && (short.events.length < events.length || short.partial);
  return { id:a.id, mode:a.mode, events, ...(partial ? { partial:true } : {}) };
}

export function mergeEnglishHistory(histories: EnglishHistory[]): EnglishHistory {
  const deleted = new Set(histories.flatMap(h => h.deleted ?? []));
  const byId = new Map<string, HistoryRound>();
  for (const history of histories) for (const row of history.rounds) {
    if (deleted.has(row.id)) continue;
    const events = row.events.filter(e => !deleted.has(attemptKey(row.id,e[0])));
    if (!events.length) continue;
    const prior = byId.get(row.id);
    const active = { ...row, events };
    byId.set(row.id, prior ? mergeRound(prior,active) : active);
  }
  const result: EnglishHistory = { version:1, rounds:[...byId.values()].sort(compareId) };
  if (deleted.size) result.deleted = [...deleted].sort();
  if (englishCount(result) + deleted.size > 50000) throw new Error("ENGLISH_TOO_LARGE");
  return result;
}

function restore(row: HistoryRound, prior?: Round): Round {
  const responses = row.events.map((e,i) => {
    const local = prior?.responses[i];
    if (local) return e[9] ? { ...local, adjustment:e[9] } : local;
    return {
      time:e[3], grade:e[4], choice:e[6] < 0 ? undefined : e[6], adjustment:e[9],
      correct:e[7] ? [...e[7]].map(c => c === "1") : undefined, usedHint:e[8]
    };
  });
  if (prior && prior.responses.length === row.events.length) {
    if (unfinished(prior) && !row.partial && !prior.remotePartial) throw new Error("ENGLISH_CONFLICT");
    return { ...prior, responses, ...(prior.remotePartial && !row.partial ? { remotePartial:false } : {}) };
  }
  if (prior && prior.cursor < prior.refs.length) throw new Error("ENGLISH_CONFLICT");
  const refs = row.events.map(([id,version,revision,,,order]) =>
    ({ id, version, revision, order:order ? [...order].map(Number) : undefined }));
  return { id:row.id, mode:row.mode, hints:false, cursor:refs.length, refs, responses, remotePartial:row.partial };
}

export function mergeLocalEnglish(local: LocalEnglish | undefined, history: EnglishHistory): LocalEnglish {
  const before = englishHistory(local);
  const merged = mergeEnglishHistory([before,history]);
  const changed = JSON.stringify(before) !== JSON.stringify(merged);
  const byId = new Map(pruneRounds(local?.rounds ?? [],new Set(merged.deleted)).map(r => [r.id,r]));
  for (const row of merged.rounds) byId.set(row.id,restore(row,byId.get(row.id)));
  return { serial:(local?.serial ?? 0) + Number(changed), rounds:[...byId.values()], deleted:merged.deleted };
}

// Guest transfer stays on this device. Preserve both private answers and
// unfinished sessions, unless two incompatible drafts need user intervention.
export function adoptEnglish(account?: LocalEnglish, guest?: LocalEnglish) {
  if (!guest?.rounds.length && !guest?.deleted?.length) return account;
  const merged = mergeLocalEnglish(account,englishHistory(guest));
  const byId = new Map(merged.rounds.map(r => [r.id,r]));
  for (const round of pruneRounds(guest.rounds,new Set(merged.deleted))) {
    const prior = byId.get(round.id);
    if (!prior) {
      byId.set(round.id,round);
      continue;
    }
    const active = round.cursor < round.refs.length;
    if (active && (prior.cursor < prior.refs.length || prior.responses.length > round.responses.length)) {
      throw new Error("ENGLISH_CONFLICT");
    }
    const responses = prior.responses.map((response,i) => {
      const input = round.responses[i]?.input;
      if (!input) return response;
      if (response.input && JSON.stringify(response.input) !== JSON.stringify(input)) throw new Error("ENGLISH_CONFLICT");
      return { ...response, input };
    });
    byId.set(round.id,{ ...(active ? round : prior), responses });
  }
  return { ...merged, serial:(account?.serial ?? 0)+1, rounds:[...byId.values()] };
}
