"use client";

import { useEffect, useId, useRef } from "react";

// The rating control owns focus after self-assessment. On touch devices
// focus the prompt first so the keyboard does not cover a new question.
export function useQuestionFocus<T extends HTMLInputElement | HTMLTextAreaElement>(
  showingFeedback: boolean, paused: boolean
) {
  const promptId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLHeadingElement>(null);
  const input = useRef<T>(null);

  useEffect(() => {
    if (paused) return;
    if (showingFeedback) {
      feedback.current?.focus({ preventScroll:true });
      feedback.current?.scrollIntoView({ block:"nearest" });
    } else {
      window.scrollTo({ top:0, behavior:"instant" });
      const target = window.matchMedia("(pointer: fine)").matches && input.current ? input.current : heading.current;
      target?.focus({ preventScroll:true });
    }
  }, [showingFeedback,paused]);

  return { promptId, heading, feedback, input };
}
