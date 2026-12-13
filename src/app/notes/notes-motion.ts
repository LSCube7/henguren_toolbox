"use client";

import { flushSync } from "react-dom";

export const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

export async function transitionNotes(update: () => void) {
  if (!document.startViewTransition ||
    !CSS.supports("selector(:active-view-transition-type(notes-screen))") ||
    window.matchMedia(reducedMotionQuery).matches
  ) {
    update();
    return;
  }

  const transition = document.startViewTransition({
    types: ["notes-screen"],
    update: () => flushSync(update)
  });
  // Resizing can skip the visual transition while the update still succeeds.
  void transition.ready.catch((error: unknown) => {
    if (!(error instanceof DOMException && (error.name === "AbortError" || error.name === "InvalidStateError"))) {
      console.error(error);
    }
  });
  // Keep storage operations busy until their new view has committed.
  await transition.updateCallbackDone;
}
