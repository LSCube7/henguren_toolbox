import { hasNotesChoices, parseNotesQuestion, pickNotesQuestions } from "./notes-quiz.ts";
import type { NotesAttempt, NotesPracticeMode, NotesProgress, NotesQuestion, NotesSession } from "./notes-types";

const notesProgressSchemaVersion = 1 as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requiredString(value: unknown, label: string) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`课下注释进度中的${label}无效。`);
  }
  return value;
}

function requiredDate(value: unknown, label: string) {
  const date = requiredString(value, label);
  if (Number.isNaN(Date.parse(date)) || new Date(date).toISOString() !== date) {
    throw new Error(`课下注释进度中的${label}不是有效的 ISO 日期。`);
  }
  return date;
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(",")}}`;
}

export function emptyNotesProgress(): NotesProgress {
  return { schemaVersion: notesProgressSchemaVersion, attempts: [], session: null };
}

function parseMode(value: unknown): NotesPracticeMode {
  if (value === undefined) return "choice";
  if (value === "choice" || value === "recall") return value;
  throw new Error("课下注释进度中的练习模式无效。");
}

export function isNotesAttemptPending(attempt: NotesAttempt): boolean {
  return attempt.mode === "choice" ? !attempt.correct : attempt.rating !== "remembered";
}

export function latestNotesAttempts(attempts: NotesAttempt[], mode: NotesPracticeMode): NotesAttempt[] {
  const latest = new Map<string, NotesAttempt>();
  [...attempts].sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)).forEach((attempt) => {
    if (attempt.mode === mode) latest.set(JSON.stringify([attempt.question.id, attempt.question.revision]), attempt);
  });
  return Array.from(latest.values()).sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}

export function notesModeAt(session: NotesSession, index = session.index) {
  return session.modes?.[index] ?? session.mode;
}

function replayId(sessionId: string, question: NotesQuestion, mode: NotesPracticeMode) {
  return `${sessionId}:${question.id}@${question.revision}@${mode}`;
}

export function notesAttemptId(session: NotesSession, index = session.index) {
  const question = session.questions[index];
  return session.modes ? replayId(session.id, question, notesModeAt(session, index)) : `${session.id}:${question.id}`;
}

export function createNotesReplay(items: Pick<NotesAttempt, "question" | "mode">[]): NotesSession {
  if (!items.length) throw new Error("没有可重练的记录。");
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(), mode: items[0].mode, modes: items.map((item) => item.mode),
    questions: items.map(({ question, mode }) => mode === "choice" ? pickNotesQuestions([question], 1)[0] : question),
    index: 0, createdAt: now, updatedAt: now
  };
}

export function parseNotesSession(value: unknown): NotesSession {
  if (!isRecord(value)) throw new Error("课下注释进度中的会话无效。");
  const questionsRaw = value.questions;
  if (!Array.isArray(questionsRaw) || questionsRaw.length === 0) {
    throw new Error("课下注释进度中的会话题目无效。");
  }
  const mode = parseMode(value.mode);
  const modes = value.modes;
  if (modes !== undefined && (!Array.isArray(modes) || modes.length !== questionsRaw.length ||
    modes[0] !== mode || modes.some((item) => item !== "choice" && item !== "recall"))) {
    throw new Error("课下注释重练题目与练习模式不一致。");
  }
  const questionIds = new Set<string>();
  const questions = questionsRaw.map((questionValue, position) => {
    const question = parseNotesQuestion(questionValue);
    const itemMode = modes?.[position] ?? mode;
    const key = modes ? replayId("", question, itemMode) : question.id;
    if (itemMode === "choice" && !hasNotesChoices(question)) throw new Error("课下注释选择练习的会话包含未编排选项的题目。");
    if (questionIds.has(key)) throw new Error("课下注释进度中的会话含有重复题目。");
    questionIds.add(key);
    return question;
  });
  const index = value.index;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > questions.length) {
    throw new Error("课下注释进度中的会话位置无效。");
  }
  return {
    id: requiredString(value.id, "会话 ID"),
    mode,
    ...(modes ? { modes: modes.map(parseMode) } : {}),
    questions,
    index,
    createdAt: requiredDate(value.createdAt, "会话创建时间"),
    updatedAt: requiredDate(value.updatedAt, "会话更新时间")
  };
}

function parseAttempt(value: unknown): NotesAttempt {
  if (!isRecord(value)) throw new Error("课下注释进度中的答题记录无效。");
  const sessionId = requiredString(value.sessionId, "答题记录会话 ID");
  const question = parseNotesQuestion(value.question);
  const mode = parseMode(value.mode);
  const id = requiredString(value.id, "答题记录 ID");
  if (id !== `${sessionId}:${question.id}` && id !== replayId(sessionId, question, mode)) {
    throw new Error("课下注释进度中的答题记录 ID 不匹配。");
  }
  const createdAt = requiredDate(value.createdAt, "答题时间");
  if (mode === "recall") {
    const rating = value.rating;
    if (rating !== "remembered" && rating !== "uncertain" && rating !== "forgotten") {
      throw new Error("课下注释进度中的回忆评价无效。");
    }
    if ("correct" in value || "selectedOptionId" in value) {
      throw new Error("课下注释进度中的回忆记录不能包含选择题答案。");
    }
    return { id, sessionId, question, mode, rating, createdAt };
  }
  if ("rating" in value) throw new Error("课下注释进度中的选择题记录不能包含回忆评价。");
  const selectedOptionId = requiredString(value.selectedOptionId, "所选选项");
  if (!hasNotesChoices(question) || !question.options.some((option) => option.id === selectedOptionId)) {
    throw new Error("课下注释进度中的答题记录选择了不存在的选项。");
  }
  const correct = value.correct;
  if (typeof correct !== "boolean" || correct !== (selectedOptionId === question.correctOptionId)) {
    throw new Error("课下注释进度中的答题正确性无效。");
  }
  return { id, sessionId, question, mode, selectedOptionId, correct, createdAt };
}

function dedupeAttempts(attempts: NotesAttempt[]) {
  const byId = new Map<string, NotesAttempt>();
  const sessionModes = new Map<string, NotesPracticeMode | "replay">();
  attempts.forEach((attempt) => {
    const mode = sessionModes.get(attempt.sessionId);
    const kind = attempt.id === replayId(attempt.sessionId, attempt.question, attempt.mode) ? "replay" : attempt.mode;
    if (mode && mode !== kind) throw new Error("课下注释进度中的同一会话练习模式不一致。");
    sessionModes.set(attempt.sessionId, kind);
    const existing = byId.get(attempt.id);
    if (existing && stableSerialize(existing) !== stableSerialize(attempt)) {
      throw new Error(`课下注释进度中的答题记录 ${attempt.id} 存在冲突。`);
    }
    byId.set(attempt.id, attempt);
  });
  return Array.from(byId.values()).sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}

function sameQuestionSnapshot(left: NotesQuestion, right: NotesQuestion) {
  return stableSerialize(left) === stableSerialize(right);
}

function answeredPrefixLength(session: NotesSession, attempts: NotesAttempt[]) {
  const positions = new Map(session.questions.map((_, index) => [notesAttemptId(session, index), index]));
  const answered = new Set<number>();
  for (const attempt of attempts) {
    if (attempt.sessionId !== session.id) continue;
    const index = positions.get(attempt.id);
    if (index === undefined) throw new Error("课下注释进度中的答题记录不属于当前会话。");
    if (attempt.mode !== notesModeAt(session, index)) throw new Error("课下注释进度中的答题记录与会话练习模式不一致。");
    if (!sameQuestionSnapshot(session.questions[index], attempt.question)) {
      throw new Error("课下注释进度中的答题记录与会话题目快照不一致。");
    }
    answered.add(index);
  }
  let length = 0;
  while (answered.has(length)) length++;
  if (length !== answered.size) throw new Error("课下注释进度中的答题记录位于当前会话的未来位置。");
  return length;
}

export function parseNotesProgress(value: unknown): NotesProgress {
  if (!isRecord(value) || value.schemaVersion !== notesProgressSchemaVersion || !Array.isArray(value.attempts)) {
    throw new Error("课下注释进度备份格式不受支持。");
  }
  const progress = {
    schemaVersion: notesProgressSchemaVersion,
    attempts: dedupeAttempts(value.attempts.map(parseAttempt)),
    session: value.session === null ? null : parseNotesSession(value.session)
  };
  if (progress.session) {
    const length = answeredPrefixLength(progress.session, progress.attempts);
    if (length < progress.session.index) throw new Error("课下注释进度中的会话缺少已完成题目的答题记录。");
    if (length > progress.session.index + 1) throw new Error("课下注释进度中的答题记录位于当前会话的未来位置。");
  }
  return progress;
}

export function mergeNotesProgressData(local: NotesProgress, incoming: NotesProgress): NotesProgress {
  const normalizedLocal = parseNotesProgress(local);
  const normalizedIncoming = parseNotesProgress(incoming);
  const attempts = dedupeAttempts([...normalizedLocal.attempts, ...normalizedIncoming.attempts]);
  let session = normalizedLocal.session;

  if (session) {
    const localSession = session;
    if (normalizedIncoming.session?.id === localSession.id && (normalizedIncoming.session.mode !== localSession.mode || JSON.stringify(normalizedIncoming.session.modes) !== JSON.stringify(localSession.modes))) {
      throw new Error("课下注释进度合并失败：同一会话的练习模式不一致。");
    }
    if (normalizedIncoming.session?.id === localSession.id && stableSerialize(normalizedIncoming.session.questions) !== stableSerialize(localSession.questions)) {
      throw new Error("课下注释进度合并失败：同一会话的题目快照不一致。");
    }
    const prefixLength = answeredPrefixLength(localSession, attempts);
    // Import only contributes historical attempts. It never restores or replaces the
    // active session. Matching attempts may move the local cursor through a complete
    // prefix, and never move it backwards.
    const localPrefixLength = answeredPrefixLength(localSession, normalizedLocal.attempts);
    session = prefixLength > localPrefixLength
      ? { ...localSession, index: Math.max(localSession.index, prefixLength) }
      : localSession;
  }

  const merged = { schemaVersion: notesProgressSchemaVersion, attempts, session };
  return parseNotesProgress(merged);
}
