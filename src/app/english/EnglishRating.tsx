"use client";

import { useEffect, useRef } from "react";
import { M3eButton } from "@m3e/react/button";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { mastery, type Grade, type Round } from "@/lib/english-quiz";

const ratings: Grade[] = ["no", "maybe", "yes"];

export function EnglishRating({ round, busy, rate, next, guidance }: {
  guidance?: string;
  round: Round; busy: boolean; rate: (grade: Grade) => void; next: () => void;
}) {
  const { t } = useI18n();
  const record = round.responses[round.cursor];
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!record || busy) return;
    const row = actions.current;
    row?.querySelector("m3e-button")?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }, [record, busy]);

  return record ? (
    <div className="notes-progress-line english-assessed notes-content-enter" ref={actions}>
      <span className="notes-label" role="status">{t(`english.${mastery(record)}`)}</span>
      <M3eButton variant="filled" disabled={busy} onClick={next}>
        {t(round.cursor + 1 === round.refs.length ? "notes.results" : "notes.next")}
      </M3eButton>
    </div>
  ) : (
    <div className="notes-progress-line english-rate-line">
      {guidance && <p className="notes-label">{guidance}</p>}
      <div className="english-rating" role="group" aria-label={t("english.rate")}>
        {ratings.map(grade => <M3eButton key={grade} size="small" variant="tonal"
          disabled={busy} onClick={() => rate(grade)}>{t(`english.${grade}`)}</M3eButton>)}
      </div>
    </div>
  );
}
