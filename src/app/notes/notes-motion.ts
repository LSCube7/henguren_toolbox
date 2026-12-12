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
  // Keep storage operations busy until their new view has committed.
  await transition.updateCallbackDone;
}
