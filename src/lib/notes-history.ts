import type { NotesAttempt, NotesPracticeMode, NotesQuestion } from "./notes-types";

export type NotesHistoryStatus = "pending" | "resolved";
export type NotesHistoryView = NotesHistoryStatus | "all";

export type NotesHistoryEntry = {
  key: string;
  question: NotesQuestion;
  mode: NotesPracticeMode;
  attempts: NotesAttempt[];
  firstAt: string;
  latestAt: string;
  latestAttempt: NotesAttempt;
  needsReviewCount: number;
  status: NotesHistoryStatus;
};

export type NotesHistoryFilter = {
  view?: NotesHistoryView;
  workId?: string;
  mode?: NotesPracticeMode;
  search?: string;
  sort?: "recent" | "difficulty";
};

function compareAttempts(left: NotesAttempt, right: NotesAttempt) {
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}

/** Return the stable history identity required by the notes history page. */
export function notesHistoryKey(attempt: NotesAttempt) {
  return `${attempt.question.id}@${attempt.question.revision}@${attempt.mode}`;
}

/** Whether this attempt leaves the question in the review queue. */
export function notesAttemptNeedsReview(attempt: NotesAttempt) {
  return attempt.mode === "choice" ? !attempt.correct : attempt.rating !== "remembered";
}

/**
 * Group snapshots from local progress into reviewable history entries.
 * Groups with no incorrect or uncertain/forgotten attempt are omitted because
 * they have never belonged to the history view.
 */
export function buildNotesHistory(attempts: NotesAttempt[]): NotesHistoryEntry[] {
  const grouped = new Map<string, NotesAttempt[]>();
  for (const attempt of attempts) {
    const key = notesHistoryKey(attempt);
    const group = grouped.get(key);
    if (group) group.push(attempt);
    else grouped.set(key, [attempt]);
  }

  return Array.from(grouped, ([key, group]) => {
    const orderedAttempts = [...group].sort(compareAttempts);
    const latestAttempt = orderedAttempts[orderedAttempts.length - 1];
    const needsReviewCount = orderedAttempts.filter(notesAttemptNeedsReview).length;
    return {
      key,
      question: latestAttempt.question,
      mode: latestAttempt.mode,
      attempts: orderedAttempts,
      firstAt: orderedAttempts[0].createdAt,
      latestAt: latestAttempt.createdAt,
      latestAttempt,
      needsReviewCount,
      status: notesAttemptNeedsReview(latestAttempt) ? "pending" : "resolved"
    } satisfies NotesHistoryEntry;
  })
    .filter((entry) => entry.attempts.some(notesAttemptNeedsReview))
    .sort((left, right) => right.latestAt.localeCompare(left.latestAt) || right.key.localeCompare(left.key));
}

export function notesHistoryWorks(entries: NotesHistoryEntry[], locale: string) {
  const titles = new Map<string, string>();
  for (const { question } of entries) {
    if (!titles.has(question.workId)) titles.set(question.workId, question.title);
  }
  return Array.from(titles, ([id, label]) => ({ id, label }))
    .sort((left, right) => left.label.localeCompare(right.label, locale));
}

export function normalizeNotesSearch(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]/gu, "");
}

export function filterNotesHistory(entries: NotesHistoryEntry[], filter: NotesHistoryFilter = {}) {
  const view = filter.view ?? "pending";
  const terms = filter.search?.split(/\s+/).map(normalizeNotesSearch).filter(Boolean) ?? [];
  const matches = entries.filter((entry) => {
    if (view !== "all" && entry.status !== view) return false;
    if (filter.workId && entry.question.workId !== filter.workId) return false;
    if (filter.mode && entry.mode !== filter.mode) return false;
    if (!terms.length) return true;
    const { target, sentence, title, book } = entry.question;
    const fields = [target.text, sentence, title, book].map(normalizeNotesSearch);
    return terms.every((term) => fields.some((field) => field.includes(term)));
  });
  if (filter.sort === "difficulty") matches.sort((left, right) => right.needsReviewCount - left.needsReviewCount);
  return matches;
}
