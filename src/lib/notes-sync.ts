import catalog from "../assets/js/notes/catalog.json" with { type: "json" };
import type { NotesAttempt, NotesManifestEntry, NotesPracticeMode, NotesProgress, NotesQuestion, NotesRecallRating, NotesSession } from "./notes-types.ts";

// Each published question ID starts with its work ID. The option permutation
// refers to the four stable option IDs in lexical order, never to answer text.
export type QuestionRef = [id: string, pack: number, revision: number, order: string];
type Answer = number | NotesRecallRating; // Displayed option index or self-rating.
type AnswerEvent = [...QuestionRef, time: number, answer: Answer];
type Round = { id: string; mode: NotesPracticeMode | "replay"; events: AnswerEvent[] };
export type NotesSyncSnapshot = { version: 2; rounds: Round[] };
type StoredSession = Omit<NotesSession, "questions"> & { questions: QuestionRef[] };
export type StoredNotes = NotesSyncSnapshot & { session: StoredSession | null };
export type QuestionLookup = (id: string, pack: number) => NotesQuestion | undefined;

// Entries hold [revision, correct option index or null for recall-only].
const questionIndex: Record<string, Record<string, (number | null)[]>> = catalog;
const latestPack = new Map<string, number>();
for (const key of Object.keys(questionIndex)) {
  const [work, version] = key.split("@");
  latestPack.set(work, Math.max(latestPack.get(work) ?? 0, Number(version)));
}

// The 5 MiB cloud snapshot has an additional event limit. Local merges
// and file imports are independent of the cloud quota.
const cloudAttemptLimit = 50000;

export function notesPackKey(id: string, version: number) {
  // The generator checks that every ID ends in "-q" and three digits.
  return `${id.slice(0, -5)}@${version}`;
}

/** Setup needs only the selected revisions and each question's latest outcome. */
export function notesScope(history: NotesSyncSnapshot | undefined, entries: NotesManifestEntry[], mode: NotesPracticeMode) {
  const selected = new Map(entries.map(({ id, version }) => [id, questionIndex[`${id}@${version}`]]));
  const latest = new Map<string, { time: number; attemptId: string; pending: boolean; work: string }>();
  for (const round of history?.rounds ?? []) {
    for (const event of round.events) {
      if (modeOf(event) !== mode) continue;
      const [id, version, revision, order, time, answer] = event;
      if (!questionIndex[notesPackKey(id, version)]) continue;
      const work = id.slice(0, -5);
      const item = selected.get(work)?.[id.slice(-3)];
      if (!item || item[0] !== revision) continue;
      const attemptId = eventId(round, event);
      const previous = latest.get(id);
      if (previous && (previous.time > time || (previous.time === time && previous.attemptId >= attemptId))) continue;
      const pending = typeof answer === "number" ? Number(order[answer]) !== item[1] : answer !== "remembered";
      latest.set(id, { time, attemptId, pending, work });
    }
  }
  const pendingIds = new Set<string>();
  const pendingWorks = new Set<string>();
  for (const [id, result] of latest) {
    if (!result.pending) continue;
    pendingIds.add(id);
    pendingWorks.add(result.work);
  }
  return { practiced: latest.size, pendingIds, pendingWorks };
}

/** Only resolve the current round when practicing. Other editions may be offline. */
export function currentNotesRound(notes: StoredNotes): StoredNotes {
  return { ...notes, rounds: notes.rounds.filter((round) => round.id === notes.session?.id) };
}

export function replaceNotesRound(notes: StoredNotes, current: NotesProgress): StoredNotes {
  const packed = packNotesProgress(current);
  return { ...packed, rounds: [...notes.rounds.filter((round) => round.id !== current.session?.id), ...packed.rounds] };
}

export function notesCount(history?: NotesSyncSnapshot) {
  return history?.rounds.reduce((count, round) => count + round.events.length, 0) ?? 0;
}

export function notesHistory(notes?: StoredNotes): NotesSyncSnapshot {
  return { version: 2, rounds: notes?.rounds ?? [] };
}

function reference(question: NotesQuestion): QuestionRef {
  if (!question.packVersion) throw new Error("NOTES_MISSING_PACK_VERSION");
  const ids = question.options?.map(({ id }) => id).sort();
  const order = ids && question.options ? question.options.map(({ id }) => ids.indexOf(id)).join("") : "";
  return [question.id, question.packVersion, question.revision, order];
}

function modeOf(event: AnswerEvent) {
  return typeof event[5] === "number" ? "choice" : "recall";
}

function eventId(round: Round, event: AnswerEvent) {
  const id = `${round.id}:${event[0]}`;
  return round.mode === "replay" ? `${id}@${event[2]}@${modeOf(event)}` : id;
}

export function packNotesHistory(attempts: NotesAttempt[]): NotesSyncSnapshot {
  const rounds = new Map<string, Round>();
  for (const attempt of attempts) {
    const { sessionId: id, question } = attempt;
    const mode = attempt.id === `${id}:${question.id}` ? attempt.mode : "replay";
    const round: Round = rounds.get(id) ?? { id, mode, events: [] };
    const answer = attempt.mode === "recall" ? attempt.rating : question.options?.findIndex((o) => o.id === attempt.selectedOptionId);
    if (answer === undefined || answer === -1 || mode !== round.mode) throw new Error("INVALID_NOTES");
    const event: AnswerEvent = [...reference(question), Date.parse(attempt.createdAt), answer];
    if (eventId(round, event) !== attempt.id) throw new Error("INVALID_NOTES");
    round.events.push(event);
    rounds.set(id, round);
  }
  return { version: 2, rounds: Array.from(rounds.values()) };
}

export function packNotesProgress({ attempts, session }: NotesProgress): StoredNotes {
  return { ...packNotesHistory(attempts), session: session && { ...session, questions: session.questions.map(reference) } };
}

function restore([id, pack, revision, order]: QuestionRef | AnswerEvent, lookup: QuestionLookup): NotesQuestion {
  const q = lookup(id, pack);
  if (!q || q.id !== id || q.packVersion !== pack || q.revision !== revision) throw new Error("NOTES_VERSION_UNAVAILABLE");
  if (!q.options && !order) return q;
  if (!q.options || order.split("").sort().join("") !== "0123") throw new Error("INVALID_NOTES");
  const options = [...q.options].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { ...q, options: Array.from(order, (digit) => options[Number(digit)]) };
}

export function unpackNotesHistory(history: NotesSyncSnapshot, lookup: QuestionLookup): NotesProgress {
  const attempts = history.rounds.flatMap((round) => round.events.map((event): NotesAttempt => {
    const question = restore(event, lookup);
    const base = { id: eventId(round, event), sessionId: round.id, createdAt: new Date(event[4]).toISOString(), question };
    const answer = event[5];
    if (typeof answer !== "number") return { ...base, mode: "recall", rating: answer };
    const selectedOptionId = question.options?.[answer]?.id;
    if (!selectedOptionId) throw new Error("INVALID_NOTES");
    return { ...base, mode: "choice", selectedOptionId, correct: selectedOptionId === question.correctOptionId };
  }));
  attempts.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return { schemaVersion: 1, attempts, session: null };
}

export function unpackNotesProgress(notes: StoredNotes, lookup: QuestionLookup): NotesProgress {
  const { session } = notes;
  return {
    ...unpackNotesHistory(notes, lookup),
    session: session && { ...session, questions: session.questions.map((ref) => restore(ref, lookup)) }
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// Validate against a small release index. No textbook data is loaded by sync routes.
function validateEvent(value: unknown, mode: Round["mode"], allowNewer: boolean): asserts value is AnswerEvent {
  if (!Array.isArray(value) || value.length !== 6) throw new Error("INVALID_NOTES");
  const [id, pack, revision, order, time, answer] = value;
  if (typeof id !== "string" || id.length > 200 || !/^[a-z0-9-]+-q[0-9]{3}$/.test(id) ||
    !Number.isSafeInteger(pack) || pack < 1 || !Number.isSafeInteger(revision) || revision < 1 ||
    !Number.isSafeInteger(time) || time < 0 || time > 8640000000000000) throw new Error("INVALID_NOTES");
  const expected = questionIndex[notesPackKey(id, pack)]?.[id.slice(-3)];
  // Older clients can transport newer references but must not grade them.
  // A known pack must always match the exact question ID and revision.
  if (expected ? expected[0] !== revision : !allowNewer || pack <= (latestPack.get(id.slice(0, -5)) ?? 0)) {
    throw new Error("NOTES_VERSION_UNAVAILABLE");
  }
  const hasOptions = typeof order === "string" && order.length === 4 && order.split("").sort().join("") === "0123";
  if ((!hasOptions && order !== "") || (expected && hasOptions !== (expected[1] !== null))) {
    throw new Error("INVALID_NOTES");
  }
  if (typeof answer === "number") {
    if (mode === "recall" || !hasOptions || !Number.isInteger(answer) || answer < 0 || answer > 3) throw new Error("INVALID_NOTES");
  } else if (mode === "choice" || (answer !== "forgotten" && answer !== "uncertain" && answer !== "remembered")) {
    throw new Error("INVALID_NOTES");
  }
}

export function parseNotesHistory(value: unknown, source: "cloud" | "replica" | "backup" = "cloud"): NotesSyncSnapshot {
  if (!record(value) || value.version !== 2 || !Array.isArray(value.rounds) || Object.keys(value).length !== 2) throw new Error("INVALID_NOTES");
  let count = 0;
  const rounds = value.rounds.map((item: unknown): Round => {
    if (!record(item) || Object.keys(item).length !== 3) throw new Error("INVALID_NOTES");
    const { id, mode, events } = item;
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id) ||
      (mode !== "choice" && mode !== "recall" && mode !== "replay") || !Array.isArray(events) || !events.length) {
      throw new Error("INVALID_NOTES");
    }
    count += events.length;
    if (source !== "backup" && count > cloudAttemptLimit) throw new Error("NOTES_TOO_LARGE");
    return { id, mode, events: events.map((event: unknown) => { validateEvent(event, mode, source !== "cloud"); return event; }) };
  });
  return mergeNotesHistory([{ version: 2, rounds }], source === "backup" ? "backup" : "cloud");
}

function compareIds(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// An unfinished round can arrive again with a longer prefix. Merge by answer,
// then canonicalize the result so sync retries have the same content hash.
export function mergeNotesHistory(snapshots: NotesSyncSnapshot[], source: "cloud" | "backup" | "local" = "cloud"): NotesSyncSnapshot {
  const rounds = new Map<string, Round>();
  const seen = new Map<string, AnswerEvent>();
  for (const snapshot of snapshots) {
    for (const { id, mode, events } of snapshot.rounds) {
      const round: Round = rounds.get(id) ?? { id, mode, events: [] };
      if (round.mode !== mode) throw new Error("NOTES_CONFLICT");
      for (const event of events) {
        const key = eventId(round, event);
        const previous = seen.get(key);
        if (previous) {
          if (previous.some((field, index) => field !== event[index])) throw new Error("NOTES_CONFLICT");
          continue;
        }
        seen.set(key, event);
        if (source === "cloud" && seen.size > cloudAttemptLimit) throw new Error("NOTES_TOO_LARGE");
        round.events.push(event);
      }
      rounds.set(id, round);
    }
  }
  for (const round of rounds.values()) {
    round.events.sort((a, b) => a[4] - b[4] || compareIds(eventId(round, a), eventId(round, b)));
  }
  return { version: 2, rounds: Array.from(rounds.values()).sort((a, b) => compareIds(a.id, b.id)) };
}

export function mergeStoredNotes(local: StoredNotes | undefined, incoming: NotesSyncSnapshot): StoredNotes {
  const merged = mergeNotesHistory([notesHistory(local), incoming], "local");
  const session = local?.session;
  if (!session) return { ...merged, session: null };
  const round = merged.rounds.find(({ id }) => id === session.id);
  if (!round) return { ...merged, session };
  if (round.mode !== (session.modes ? "replay" : session.mode)) throw new Error("NOTES_CONFLICT");
  const answered = new Map(round.events.map((event) => [eventId(round, event), event]));
  for (let i = 0; i < answered.size; i++) {
    const ref = session.questions[i];
    if (!ref) throw new Error("NOTES_CONFLICT");
    const base = `${session.id}:${ref[0]}`;
    const key = session.modes ? `${base}@${ref[2]}@${session.modes[i]}` : base;
    const event = answered.get(key);
    if (!event || ref.some((field, index) => field !== event[index])) throw new Error("NOTES_CONFLICT");
  }
  // Duplicate imports must keep the user on the current feedback screen.
  const previous = local.rounds.find(({ id }) => id === session.id)?.events.length ?? 0;
  return { ...merged, session: answered.size > previous ? { ...session, index: answered.size } : session };
}
