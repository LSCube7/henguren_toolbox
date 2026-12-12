import { notesHistoryKey } from "./notes-history";
import type { NotesAttempt, NotesPracticeMode } from "./notes-types";

export function notesHistoryPath(sessionId: string, attempt?: NotesAttempt) {
  const fragment = new URLSearchParams({ result: sessionId });
  if (attempt) fragment.set("entry", notesHistoryKey(attempt));
  return "/notes/history#" + fragment;
}

export function notesResultsPath(sessionId: string) {
  return "/notes#" + new URLSearchParams({ result: sessionId });
}

export function replaceNotesResult(sessionId: string | null) {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  fragment.delete("replay");
  if (sessionId === null) fragment.delete("result");
  else fragment.set("result", sessionId);
  url.hash = fragment.toString();
  if (url.href === window.location.href) return;
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function notesReviewPath(mode: NotesPracticeMode, workId: string) {
  return "/notes#" + new URLSearchParams({ review: mode, work: workId });
}
