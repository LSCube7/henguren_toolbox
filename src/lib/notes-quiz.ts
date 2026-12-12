import type { NotesChoiceQuestion, NotesPack, NotesQuestion } from "./notes-types.ts";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("NOTES_INVALID_OBJECT");
  return value as Record<string, unknown>;
}

function text(value: unknown, max = 10000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error("NOTES_INVALID_TEXT");
  return value;
}

function integer(value: unknown, min = 1): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) throw new Error("NOTES_INVALID_INTEGER");
  return value;
}

export function hasNotesChoices(question: NotesQuestion): question is NotesChoiceQuestion {
  return question.options !== undefined;
}

function parseChoices(q: Record<string, unknown>) {
  if (!Array.isArray(q.options) || q.options.length !== 4) throw new Error("NOTES_FOUR_OPTIONS_REQUIRED");
  const options = q.options.map((value) => {
    const option = object(value);
    return { id: text(option.id, 200), text: text(option.text, 500), explanation: text(option.explanation) };
  });
  const normalized = options.map((option) => option.text.normalize("NFKC").replace(/[\s，。！？、；：,.!?;:]/gu, ""));
  if (new Set(options.map((option) => option.id)).size !== 4 || new Set(normalized).size !== 4) throw new Error("NOTES_DUPLICATE_OPTION");
  const correctOptionId = text(q.correctOptionId, 200);
  if (!options.some((option) => option.id === correctOptionId)) throw new Error("NOTES_INVALID_ANSWER");
  return { options, correctOptionId };
}

export function parseNotesQuestion(value: unknown): NotesQuestion {
  const q = object(value);
  const target = object(q.target);
  const review = object(q.review);
  const sentence = text(q.sentence);
  const targetText = text(target.text);
  const start = integer(target.start, 0);
  const end = integer(target.end);
  if (end <= start || end > sentence.length || sentence.slice(start, end) !== targetText) throw new Error("NOTES_INVALID_TARGET");
  if (q.needsReview !== false || review.status !== "approved") throw new Error("NOTES_UNREVIEWED_QUESTION");
  const reviewedAt = text(review.reviewedAt);
  if (!Number.isFinite(Date.parse(reviewedAt))) throw new Error("NOTES_INVALID_REVIEW_DATE");
  const sourceHash = text(q.sourceHash, 64);
  if (!/^[a-f0-9]{64}$/.test(sourceHash)) throw new Error("NOTES_INVALID_SOURCE_HASH");
  const promptKind = q.promptKind;
  if (promptKind !== undefined && promptKind !== "sentence" && promptKind !== "character" && promptKind !== "reference") {
    throw new Error("NOTES_INVALID_PROMPT_KIND");
  }
  const question = {
    ...(q.packVersion === undefined ? {} : { packVersion: integer(q.packVersion) }),
    id: text(q.id, 200), revision: integer(q.revision), annotationId: text(q.annotationId, 200),
    noteId: text(q.noteId, 200), bookId: text(q.bookId, 200), book: text(q.book, 200),
    workId: text(q.workId, 200), title: text(q.title, 200), sentence,
    target: { text: targetText, start, end },
    ...(promptKind === undefined ? {} : { promptKind }),
    explanation: text(q.explanation), definition: text(q.definition),
    sourceNoteTerm: text(q.sourceNoteTerm), sourceNoteDefinition: text(q.sourceNoteDefinition),
    textbookPage: integer(q.textbookPage), sourceNoteLabel: text(q.sourceNoteLabel, 100), sourceHash,
    needsReview: false,
    review: { status: "approved" as const, reviewer: text(review.reviewer), reviewedAt, basis: text(review.basis) }
  } satisfies NotesQuestion;
  if (q.options === undefined && q.correctOptionId === undefined) return question;
  return { ...question, ...parseChoices(q) };
}

export function parseNotesPack(value: unknown): NotesPack {
  const pack = object(value);
  if (pack.schemaVersion !== 1 || !Array.isArray(pack.questions) || pack.questions.length === 0 || pack.questions.length > 1000) throw new Error("NOTES_INVALID_PACK");
  const id = text(pack.id, 200);
  const bookId = text(pack.bookId, 200);
  const book = text(pack.book, 200);
  const title = text(pack.title, 200);
  const version = integer(pack.version);
  const questions = pack.questions.map((item) => ({ ...parseNotesQuestion(item), packVersion: version }));
  if (new Set(questions.map((q) => q.id)).size !== questions.length) throw new Error("NOTES_DUPLICATE_QUESTION");
  if (questions.some((q) => q.workId !== id || q.bookId !== bookId || q.book !== book || q.title !== title)) throw new Error("NOTES_PACK_SOURCE_MISMATCH");
  return { schemaVersion: 1, id, version, bookId, book, title, questions };
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Keep authored options intact; spread questions sharing context/footnotes when possible. */
export function pickNotesQuestions(pool: NotesQuestion[], count: number, random = Math.random): NotesQuestion[] {
  if (!Number.isSafeInteger(count) || count < 1) return [];
  const remaining = shuffled([...new Map(pool.map((q) => [q.id, q])).values()], random);
  const result: NotesQuestion[] = [];
  while (remaining.length && result.length < count) {
    const previous = result.at(-1);
    const different = remaining.findIndex((q) => !previous || (q.sentence !== previous.sentence && q.noteId !== previous.noteId));
    const [question] = remaining.splice(different < 0 ? 0 : different, 1);
    result.push(hasNotesChoices(question) ? { ...question, options: shuffled(question.options, random) } : question);
  }
  return result;
}
