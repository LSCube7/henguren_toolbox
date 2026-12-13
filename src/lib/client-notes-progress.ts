"use client";

import manifest from "../assets/js/notes/manifest.json";
import history from "../assets/js/notes/history.json";
import { loadAvailableNotesHistory, loadPracticePacks, type NotesProgressListener } from "./client-notes-data";
import { currentNotesRound, replaceNotesRound, mergeStoredNotes, notesHistory, notesPackKey, packNotesProgress, unpackNotesProgress, type NotesSyncSnapshot, type StoredNotes } from "./notes-sync";
import { hasNotesChoices } from "./notes-quiz.ts";

import { currentLearningOwner, readLearningPartition, updateLearningPartition } from "./client-learning-storage";
import { notesModeAt, notesAttemptId, emptyNotesProgress, parseNotesSession } from "./notes-progress";
import type { NotesManifestEntry, NotesProgress, NotesQuestion, NotesRecallRating, NotesSession } from "./notes-types";

export const notesSyncEvent = "henguren-v3-notes-synced";

const entries: NotesManifestEntry[] = [...manifest, ...history];
const packs = new Map(entries.map((entry) => [`${entry.id}@${entry.version}`, entry]));
const questions = new Map<string, Map<string, NotesQuestion>>();

export class NotesVersionError extends Error {}

async function prepareNotesPacks(notes: NotesSyncSnapshot, session?: StoredNotes["session"], notify?: NotesProgressListener) {
  const keys = new Set<string>();
  for (const round of notes.rounds) {
    for (const [id, version] of round.events) keys.add(notesPackKey(id, version));
  }
  for (const [id, version] of session?.questions ?? []) keys.add(notesPackKey(id, version));
  const needed = Array.from(keys).filter((key) => !questions.has(key)).map((key) => {
    const entry = packs.get(key);
    if (!entry) throw new NotesVersionError("NOTES_VERSION_UNAVAILABLE");
    return entry;
  });
  try {
    for (const pack of await loadPracticePacks(needed, notify)) {
      questions.set(`${pack.id}@${pack.version}`, new Map(pack.questions.map((question) => [question.id, question])));
    }
  } catch (cause) {
    throw new NotesVersionError("NOTES_VERSION_UNAVAILABLE", { cause });
  }
}

function project(notes?: StoredNotes): NotesProgress {
  if (!notes) return emptyNotesProgress();
  return unpackNotesProgress(notes, (id, version) => questions.get(notesPackKey(id, version))?.get(id));
}

export type NotesPracticeState = { stored: StoredNotes; progress: NotesProgress };

function storedOrEmpty(notes?: StoredNotes): StoredNotes {
  return notes ?? { version: 2, rounds: [], session: null };
}

// The setup screen reads only compact IndexedDB references. A results/replay
// link may open a specific saved session, never an unrelated one.
export async function readNotesPractice(open: boolean | string, notify?: NotesProgressListener): Promise<NotesPracticeState> {
  const stored = storedOrEmpty((await readLearningPartition()).noteRounds);
  if (!stored.session || (open !== true && open !== stored.session.id)) {
    return { stored, progress: emptyNotesProgress() };
  }
  const current = currentNotesRound(stored);
  await prepareNotesPacks(current, current.session, notify);
  return { stored, progress: project(current) };
}

async function updateProgress(update: (progress: NotesProgress) => NotesProgress): Promise<NotesPracticeState> {
  return updateLearningPartition(currentLearningOwner(), (partition) => {
    const notes = storedOrEmpty(partition.noteRounds);
    const progress = update(project(currentNotesRound(notes)));
    const stored = replaceNotesRound(notes, progress);
    return { partition: { ...partition, noteRounds: stored }, result: { stored, progress } };
  });
}

export async function readNotesProgress() {
  const { noteRounds } = await readLearningPartition();
  const available = await loadAvailableNotesHistory(notesHistory(noteRounds), packs);
  // Only the session metadata is needed for the resume link and replay guard.
  return { ...available, session: noteRounds?.session ?? null };
}

export async function exportNotesHistory() {
  return notesHistory((await readLearningPartition()).noteRounds);
}

export async function importNotesHistory(incoming: NotesSyncSnapshot, validateOnly = false) {
  const owner = currentLearningOwner();
  if (validateOnly) {
    mergeStoredNotes((await readLearningPartition(owner)).noteRounds, incoming);
    return;
  }
  await updateLearningPartition(owner, (partition) => ({
    partition: { ...partition, noteRounds: mergeStoredNotes(partition.noteRounds, incoming) }, result: undefined
  }));
  window.dispatchEvent(new Event(notesSyncEvent));
}

export async function saveNotesSession(session: NotesSession, expected?: Pick<NotesSession, "id" | "updatedAt"> | null): Promise<NotesPracticeState> {
  const normalized = parseNotesSession(session);
  const progress = { ...emptyNotesProgress(), session: normalized };
  const next = packNotesProgress(progress);
  await prepareNotesPacks(next, next.session);
  return updateLearningPartition(currentLearningOwner(), (partition) => {
    const current = storedOrEmpty(partition.noteRounds);
    if (expected !== undefined && (current.session?.id !== expected?.id || current.session?.updatedAt !== expected?.updatedAt)) {
      throw new Error("练习进度已在其他页面变化，请刷新后重试。");
    }
    const stored = { ...current, session: next.session };
    return { partition: { ...partition, noteRounds: stored }, result: { stored, progress } };
  });
}

export async function submitNotesAnswer(sessionId: string, questionId: string, selectedOptionId: string): Promise<NotesPracticeState> {
  return await updateProgress((progress) => {
    const session = progress.session;
    if (!session || session.id !== sessionId) throw new Error("当前课下注释会话已过期，请刷新后重试。");
    if (notesModeAt(session) !== "choice") throw new Error("当前会话不是选择练习，请刷新后重试。");
    const question = session.questions[session.index];
    if (!question || question.id !== questionId) throw new Error("当前课下注释题目已变化，请刷新后重试。");
    if (!hasNotesChoices(question) || !question.options.some((option) => option.id === selectedOptionId)) {
      throw new Error("所选答案不属于当前题目，请刷新后重试。");
    }
    const id = notesAttemptId(session);
    if (progress.attempts.some((attempt) => attempt.id === id)) return progress;
    const now = new Date().toISOString();
    return {
      ...progress,
      attempts: [...progress.attempts, {
        id,
        sessionId,
        question,
        mode: "choice",
        selectedOptionId,
        correct: selectedOptionId === question.correctOptionId,
        createdAt: now
      }],
      session: { ...session, updatedAt: now }
    };
  });
}

export async function submitNotesRecall(sessionId: string, questionId: string, rating: NotesRecallRating): Promise<NotesPracticeState> {
  return await updateProgress((progress) => {
    const session = progress.session;
    if (!session || session.id !== sessionId) throw new Error("当前课下注释会话已过期，请刷新后重试。");
    if (notesModeAt(session) !== "recall") throw new Error("当前会话不是主动回忆练习，请刷新后重试。");
    const question = session.questions[session.index];
    if (!question || question.id !== questionId) throw new Error("当前课下注释题目已变化，请刷新后重试。");
    if (rating !== "remembered" && rating !== "uncertain" && rating !== "forgotten") {
      throw new Error("回忆评价无效，请重新选择。");
    }
    const id = notesAttemptId(session);
    if (progress.attempts.some((attempt) => attempt.id === id)) return progress;
    const now = new Date().toISOString();
    return {
      ...progress,
      attempts: [...progress.attempts, { id, sessionId, question, mode: "recall", rating, createdAt: now }],
      session: { ...session, updatedAt: now }
    };
  });
}

export async function advanceNotesSession(sessionId: string, expectedIndex?: number): Promise<NotesPracticeState> {
  return await updateProgress((progress) => {
    const session = progress.session;
    if (!session || session.id !== sessionId) throw new Error("当前课下注释会话已过期，请刷新后重试。");
    if (expectedIndex !== undefined && session.index !== expectedIndex) {
      throw new Error("课下注释会话已在其他页面推进，请刷新后继续。");
    }
    if (session.index >= session.questions.length) return progress;
    const id = notesAttemptId(session);
    if (!progress.attempts.some((attempt) => attempt.id === id)) {
      throw new Error("请先提交当前题目的答案。");
    }
    const now = new Date().toISOString();
    return { ...progress, session: { ...session, index: session.index + 1, updatedAt: now } };
  });
}
