"use client";

import { M3eLinearProgressIndicator, type M3eLinearProgressIndicatorElement } from "@m3e/react/progress-indicator";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { reducedMotionQuery } from "./notes-motion";

function subscribeToMotionPreference(onChange: () => void) {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function readMotionPreference() {
  return window.matchMedia(reducedMotionQuery).matches;
}

function animateProgress(indicator: M3eLinearProgressIndicatorElement, target: number) {
  const start = indicator.value;
  if (start === target) return;

  const timing = getComputedStyle(indicator).getPropertyValue("--md-sys-motion-spring-default-effects").trim();
  const match = /^([\d.]+)(ms|s)\s+(.+)$/.exec(timing);
  if (!match || !indicator.animate) {
    indicator.value = target;
    return;
  }

  const [, time, unit, easing] = match;
  const duration = Number(time) * (unit === "s" ? 1000 : 1);
  // M3E 2.9 animates the wave itself. Sample the theme's timing to interpolate its public value.
  const animation = indicator.animate([{}, {}], { duration, easing });
  function draw() {
    if (animation.playState === "finished") {
      indicator.value = target;
      return;
    }

    const progress = animation.effect?.getComputedTiming().progress ?? 0;
    indicator.value = start + (target - start) * Math.max(0, Math.min(1, progress));
    frame = requestAnimationFrame(draw);
  }

  let frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    animation.cancel();
  };
}

export function NotesProgressIndicator({ label, max, value, finished, live = false }: {
  label: string;
  max: number;
  value: number;
  finished: boolean;
  /** Streaming values already have a cadence, so show each reading directly. */
  live?: boolean;
}) {
  const reduceMotion = useSyncExternalStore(subscribeToMotionPreference, readMotionPreference, () => false);
  const initialized = useRef(false);
  const indicator = useRef<M3eLinearProgressIndicatorElement>(null);

  useLayoutEffect(() => {
    const element = indicator.current;
    if (!element) return;
    if (!initialized.current || reduceMotion || finished || live) {
      initialized.current = true;
      element.value = value;
      return;
    }
    return animateProgress(element, value);
  }, [finished, live, reduceMotion, value]);

  return (
    <div className="notes-session-progress" role="progressbar" aria-label={label}
      aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <M3eLinearProgressIndicator
        ref={indicator}
        aria-hidden="true"
        mode="determinate"
        variant={finished || reduceMotion ? "flat" : "wavy"}
        max={max}
      />
    </div>
  );
}
