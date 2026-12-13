import catalog from "../assets/js/english/manifest.json" with { type: "json" };

export const modes = ["recall", "choice", "spell", "form", "multi", "pattern", "structure", "translate"] as const;
export type Mode = typeof modes[number];
export const scopes = ["all", "new", "done", "review"] as const;
export type Scope = typeof scopes[number];
export type Grade = "yes" | "maybe" | "no";
export type Question = {
  id: string;
  revision: number;
  prompt: string;
  answer: string;
  modes: Mode[];
  slots?: string[][];
  options?: string[];
  note?: string;
  usage?: string;
  explanation?: string;
  frame?: string;
  sample?: string;
  hint?: string;
  alternative?: string;
  related?: string[];
  core?: string[];
  concepts?: string[];
};
export type QuestionRef = { id: string; revision: number; version: number; order?: number[] };
export type Adjustment = [time: number, grade: Grade];
export type ResponseRecord = { adjustment?: Adjustment; time: number; grade: Grade; input?: string[]; correct?: boolean[]; choice?: number; usedHint?: boolean };
export type Round = {
  id: string;
  mode: Mode;
  hints: boolean;
  startedAt?: number;
  remotePartial?: boolean;
  paper?: boolean;
  parent?: { id: string; cursor: number };
  revealed?: { text: string; usedHint: boolean };
  refs: QuestionRef[];
  cursor: number;
  responses: ResponseRecord[];
};
export type LocalEnglish = { serial: number; rounds: Round[]; deleted?: string[] };

export function mastery(response: ResponseRecord) {
  return response.adjustment?.[1] ?? response.grade;
}

export function unfinished(round: Round) {
  return !!round.remotePartial || round.responses.length < round.refs.length;
}

export function resumable(round: Round) {
  return round.cursor < round.refs.length && round.refs.every(ref =>
    packVersions.some(p => ref.id.startsWith(p.id + "-") && ref.version === p.version));
}
export type PackMeta = { id: string; version: number; bytes: number; sha256: string };

const lookup: Record<string, number[]> = catalog.index;
export const packVersions: PackMeta[] = [...catalog.packs, ...catalog.history];
export const chapters = catalog.chapters.filter(c => c.ids.some(id => lookup[id][1] !== 0));
export const topics = catalog.topics.filter(topic => chapters.some(c => c.topic === topic));
export const emptyEnglish: LocalEnglish = { serial: 0, rounds: [] };

export function chapterItems(selected: string[]) {
  return [...new Set(chapters.filter(c => selected.includes(c.id)).flatMap(c => c.ids))];
}

export function supports(id: string, mode: Mode) {
  return Boolean(lookup[id]?.[1] & (1 << modes.indexOf(mode)));
}

export function latestGrades(rounds: Round[], mode: Mode) {
  const latest = new Map<string, ResponseRecord>();
  for (const round of rounds) {
    if (round.mode !== mode) continue;
    round.responses.forEach((response, i) => {
      const { id, revision } = round.refs[i];
      if (lookup[id]?.[0] === revision && (latest.get(id)?.time ?? -1) <= response.time) latest.set(id, response);
    });
  }
  return latest;
}

export function filterItems(ids: string[], mode: Mode, scope: Scope, rounds: Round[]) {
  const latest = latestGrades(rounds, mode);
  return ids.filter(id => {
    if (!supports(id, mode)) return false;
    const last = latest.get(id);
    if (scope === "new") return !last;
    if (scope === "done") return Boolean(last);
    if (scope === "review") return last && mastery(last) !== "yes";
    return true;
  });
}

export function shuffled<T>(input: T[]) {
  const output = [...input];
  for (let i = output.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [output[i], output[j]] = [output[j], output[i]];
  }
  return output;
}

export function createRound(ids: string[], mode: Mode, count: number, random: boolean, hints: boolean): Round {
  const distinct = [...new Set(ids)].filter(id => supports(id, mode));
  const picked = (random ? shuffled(distinct) : distinct).slice(0, count);
  if (!picked.length) throw new Error("ENGLISH_NO_ITEMS");
  const refs = picked.map(id => {
    const pack = catalog.packs.find(p => p.id === id.split("-")[0]);
    if (!pack) throw new Error("ENGLISH_NO_PACK");
    return { id, revision: lookup[id][0], version: pack.version,
      order: mode === "choice" ? shuffled([0,1,2,3]) : undefined };
  });
  return { id: crypto.randomUUID(), startedAt: Date.now(), mode, hints, refs, cursor: 0, responses: [] };
}

function normalizeAnswer(value: string) {
  return value.normalize("NFKC").trim().replace(/[’‘]/g, "'").replace(/[‐‑]/g, "-").replace(/\s+/g, " ").toLowerCase();
}

type SubmissionOptions = { confirmedBlank?: boolean };

export function markSlots(q: Question, input: string[], { confirmedBlank }: SubmissionOptions = {}): ResponseRecord {
  if (!q.slots?.length || q.slots.length !== input.length || (!confirmedBlank && !input.every(s => s.trim()))) {
    throw new Error("ENGLISH_INVALID_INPUT");
  }
  const correct = q.slots.map((slot,i) => {
    const answer = normalizeAnswer(input[i]);
    return answer !== "" && slot.some(word => normalizeAnswer(word) === answer);
  });
  return { input, correct, grade: correct.every(Boolean) ? "yes" : "no", time: Date.now() };
}

export function respond(round: Round, record: ResponseRecord): Round {
  if (round.cursor !== round.responses.length || round.cursor >= round.refs.length) throw new Error("ENGLISH_ALREADY_ANSWERED");
  return { ...round, revealed: undefined, responses: [...round.responses, record] };
}

export function advance(round: Round): Round {
  if (round.responses.length !== round.cursor + 1) throw new Error("ENGLISH_ANSWER_REQUIRED");
  return { ...round, cursor: round.cursor + 1 };
}

// Accept one transition at a time. A stale tab must reload, never discard a newer answer.
export function replaceRound(state: LocalEnglish, serial: number, round: Round): LocalEnglish {
  if (serial !== state.serial || state.deleted?.includes(round.id)) throw new Error("ENGLISH_STALE");
  const rounds = state.rounds.filter(r => r.id !== round.id);
  return { ...state, serial: serial + 1, rounds: [...rounds, round] };
}

export function selfAssessed(mode: Mode) {
  return mode === "recall" || mode === "pattern" || mode === "translate";
}

export function revealTranslation(round: Round, text: string, usedHint: boolean, { confirmedBlank }: SubmissionOptions = {}): Round {
  if (round.mode !== "translate" || round.revealed || round.responses.length !== round.cursor ||
      round.cursor >= round.refs.length || (!round.paper && !text.trim() && !confirmedBlank)) {
    throw new Error("ENGLISH_INVALID_INPUT");
  }
  return { ...round, revealed: { text: round.paper ? "" : text.trim(), usedHint } };
}

export function relatedRound(parent: Round, q: Question, mode: "pattern" | "structure" | "translate") {
  if (parent.parent || parent.refs[parent.cursor]?.id !== q.id || !parent.responses[parent.cursor]) {
    throw new Error("ENGLISH_INVALID_LINK");
  }
  const ids = mode === "translate" || parent.mode === "translate" ? q.related ?? [] : [q.id];
  // Keyword hints and initial letters are independent choices.
  const next = createRound(ids, mode, ids.length, false, false);
  return { ...next, parent: { id: parent.id, cursor: parent.cursor }, paper: parent.paper };
}

export function originalRound(linked: Round, rounds: Round[]) {
  const parent = linked.parent;
  if (!parent) return;
  // A paused drill must never send the learner back to a different question.
  return rounds.find(r => r.id === parent.id && r.cursor === parent.cursor && r.cursor < r.refs.length);
}
