"use client";

import { useState, type KeyboardEvent } from "react";

// All submission methods share a single confirmation for the current draft.
export function useAnswerSubmission(hasBlank: boolean, disabled: boolean, onSubmit: (confirmedBlank: boolean) => void) {
  const [confirming, setConfirming] = useState(false);
  const reset = () => setConfirming(false);

  function submit() {
    if (disabled) return;
    if (hasBlank && !confirming) {
      setConfirming(true);
      return;
    }
    reset();
    onSubmit(hasBlank && confirming);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.key === "Escape") {
      reset();
      return;
    }
    const multiline = event.currentTarget instanceof HTMLTextAreaElement;
    const enter = event.key === "Enter" && (!multiline || event.ctrlKey || event.metaKey);
    const space = event.key === " " && !multiline && !event.currentTarget.value.trim()
      && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (!enter && !space) return;
    event.preventDefault();
    if (event.repeat || disabled) return;
    submit();
    return hasBlank && !confirming;
  }

  function preventRepeat(event: KeyboardEvent<HTMLElement>) {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
  }

  return { confirming, reset, onKeyDown, buttonProps: { onClick: submit, onKeyDownCapture: preventRepeat } };
}
