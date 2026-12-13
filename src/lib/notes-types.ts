export type NotesOption = { id: string; text: string; explanation: string };

type NotesQuestionBase = {
  id: string;
  revision: number;
  /** Assigned by the validated pack reader, never inferred from the latest manifest. */
  packVersion?: number;
  annotationId: string;
  noteId: string;
  bookId: string;
  book: string;
  workId: string;
  title: string;
  sentence: string;
  target: { text: string; start: number; end: number };
  promptKind?: "sentence" | "character" | "reference";
  explanation: string;
  definition: string;
  sourceNoteTerm: string;
  sourceNoteDefinition: string;
  textbookPage: number;
  sourceNoteLabel: string;
  sourceHash: string;
  needsReview: boolean;
  review: { status: "approved"; reviewer: string; reviewedAt: string; basis: string };
};

export type NotesChoiceQuestion = NotesQuestionBase & {
  options: NotesOption[];
  correctOptionId: string;
};

export type NotesQuestion = NotesChoiceQuestion | (NotesQuestionBase & {
  options?: never;
  correctOptionId?: never;
});

export type NotesPack = {
  schemaVersion: 1;
  id: string;
  version: number;
  bookId: string;
  book: string;
  title: string;
  questions: NotesQuestion[];
};

export type NotesManifestEntry = {
  id: string;
  version: number;
  bookId: string;
  book: string;
  title: string;
  bytes: number;
  questionCount: number;
  choiceCount?: number;
  sha256: string;
};

export type NotesPracticeMode = "choice" | "recall";
export type NotesRecallRating = "remembered" | "uncertain" | "forgotten";

type NotesAttemptBase = {
  id: string;
  sessionId: string;
  question: NotesQuestion;
  createdAt: string;
};

export type NotesAttempt = NotesAttemptBase & (
  | { mode: "choice"; selectedOptionId: string; correct: boolean }
  | { mode: "recall"; rating: NotesRecallRating }
);

export type NotesSession = {
  id: string;
  mode: NotesPracticeMode;
  /** A filtered replay retains the mode of each history entry. */
  modes?: NotesPracticeMode[];
  questions: NotesQuestion[];
  index: number;
  createdAt: string;
  updatedAt: string;
};

export type NotesProgress = {
  schemaVersion: 1;
  attempts: NotesAttempt[];
  session: NotesSession | null;
};
