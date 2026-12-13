import { unfinished, type Grade, type LocalEnglish, type Round } from "./english-quiz.ts";

export type RecordChange =
  | { kind: "deleteRound" | "finishRound"; id: string }
  | { kind: "deleteAttempt"; id: string; question: string }
  | { kind: "adjust"; id: string; question: string; grade: Grade };

// Each round uses a question ID at most once. Unlike an array index this key
// stays stable when a different answer in the same round is removed.
export function attemptKey(id: string, question: string) {
  return id + "/" + question;
}

export function pruneRounds(rounds: Round[], deleted: Set<string>) {
  if (!deleted.size) return rounds;
  const next: Round[] = [];
  for (const round of rounds) {
    if (deleted.has(round.id)) continue;
    const keep = round.refs.map(ref => !deleted.has(attemptKey(round.id,ref.id)));
    if (keep.every(Boolean)) {
      next.push(round);
      continue;
    }
    const refs = round.refs.filter((_,i) => keep[i]);
    if (!refs.length) continue;
    const cursor = keep.slice(0,round.cursor).filter(Boolean).length;
    const responses = round.responses.filter((_,i) => keep[i]);
    next.push({ ...round, refs, cursor, responses, revealed:keep[round.cursor] ? round.revealed : undefined });
  }
  // A removed question must not change the return destination of a linked drill.
  const parents = new Map(rounds.map(r => [r.id,r]));
  const surviving = new Map(next.map(r => [r.id,r]));
  return next.map(round => {
    const parent = round.parent;
    if (!parent) return round;
    const original = parents.get(parent.id)?.refs[parent.cursor];
    const target = surviving.get(parent.id)?.refs[parent.cursor];
    return original && original.id !== target?.id ? { ...round, parent:undefined } : round;
  });
}

export function maintainEnglish(state: LocalEnglish, serial: number, change: RecordChange, now = Date.now()): LocalEnglish {
  const round = state.rounds.find(r => r.id === change.id);
  if (state.serial !== serial || !round) throw new Error("ENGLISH_STALE");
  const index = "question" in change ? round.refs.findIndex(ref => ref.id === change.question) : -1;
  const response = round.responses[index];
  if ("question" in change && !response) throw new Error("ENGLISH_STALE");
  const next = { ...state, serial:serial+1 };
  if (change.kind === "deleteRound" || change.kind === "deleteAttempt") {
    const deleted = new Set(state.deleted);
    if (change.kind === "deleteAttempt") deleted.add(attemptKey(round.id,change.question));
    else deleted.add(round.id);
    const rounds = pruneRounds(state.rounds,deleted);
    // An entirely local, never-graded session has no remote identity to retire.
    if (!round.responses.length && !state.deleted?.some(key => key.startsWith(round.id + "/"))) deleted.delete(round.id);
    return { ...next, rounds, deleted:[...deleted].sort() };
  }
  let updated: Round;
  if (change.kind === "adjust") {
    const responses = [...round.responses];
    responses[index] = { ...response, adjustment:[Math.max(now,(response.adjustment?.[0] ?? 0)+1),change.grade] };
    updated = { ...round, responses };
  } else {
    if (!unfinished(round) || round.remotePartial || !round.responses.length) throw new Error("ENGLISH_STALE");
    updated = { ...round, cursor:round.responses.length, refs:round.refs.slice(0,round.responses.length), revealed:undefined };
  }
  return { ...next, rounds:state.rounds.map(r => r === round ? updated : r) };
}
