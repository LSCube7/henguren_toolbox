"use client";

import { useState } from "react";
import { M3eButton } from "@m3e/react/button";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { TextAreaField } from "@/app/components/TextField";
import { useAnswerSubmission } from "@/app/components/useAnswerSubmission";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { revealTranslation, respond, type Question, type Round } from "@/lib/english-quiz";
import { EnglishRating } from "./EnglishRating";
import { useQuestionFocus } from "./useQuestionFocus";

export function EnglishTranslation({ round, question: q, save, next, busy }: {
  round: Round; question: Question; save: (r: Round) => void; next: () => void; busy: boolean;
}) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [hint, setHint] = useState(round.hints);
  const [usedHint, setUsedHint] = useState(round.hints);
  const record = round.responses[round.cursor];
  const shown = Boolean(record || round.revealed);
  const original = record?.input?.[0] ?? round.revealed?.text;
  const submission = useAnswerSubmission(!round.paper && !text.trim(), busy || shown, confirmedBlank => {
    save(revealTranslation(round, text, usedHint, { confirmedBlank }));
  });

  const { promptId, heading, feedback, input } = useQuestionFocus<HTMLTextAreaElement>(shown, busy || !!record);

  return <div className="notes-question notes-content-enter">
    <h2 id={promptId} className="notes-question-title" lang="zh-CN" tabIndex={-1} ref={heading}>{q.prompt}</h2>
    {!shown ? <>
      {round.paper ? <p className="helper-text">{t("english.paperHint")}</p> :
        <TextAreaField ref={input} aria-describedby={promptId} label={t("english.mine")} lang="en" rows={4} maxLength={2000}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false}
          value={text} onChange={event => {
            submission.reset();
            setText(event.target.value);
          }} disabled={busy} onKeyDown={submission.onKeyDown} />}
      <div className="notes-progress-line english-compare-actions">
        <M3eButton variant="text" size="small" disabled={busy} aria-expanded={hint} onClick={() => {
          if (!hint) setUsedHint(true);
          setHint(!hint);
        }}>{t(hint ? "english.hideHint" : "english.showHint")}</M3eButton>
        {hint ? <span lang="en" role="status" className="english-keyword notes-content-enter">{q.hint}</span>
          : !round.paper && <span className="notes-label english-shortcut">{t("english.compareShortcut")}</span>}
        <M3eButton variant="filled" disabled={busy} {...submission.buttonProps}>{t("english.compare")}</M3eButton>
      </div>
      {submission.confirming && <p className="notes-label" role="status">{t("english.blankCompare")}</p>}
    </> : <div className="english-feedback notes-content-enter english-comparison">
      <div className={original ? "english-parallel" : undefined}>
        {original && <section>
          <h3 className="notes-label" ref={feedback} tabIndex={-1}>{t("english.mine")}</h3>
          <p lang="en">{original}</p>
        </section>}
        <section className="notes-feedback">
          <h3 className="notes-label" ref={original ? undefined : feedback} tabIndex={-1}>{t("english.reference")}</h3>
          <p lang="en">{q.answer}</p>
        </section>
      </div>
      <EnglishRating guidance={t("english.rateHint")} round={round} next={next} busy={busy} rate={grade => save(respond(round, {
        grade, time: Date.now(), input: original ? [original] : undefined, usedHint: round.revealed?.usedHint
      }))} />
      <M3eExpansionPanel className="notes-disclosure">
        <span slot="header">{t(q.alternative ? "english.otherAndMore" : "english.more")}</span>
        <div className="english-explanation">
          {q.alternative && <section>
            <h3 className="notes-label">{t("english.alternative")}</h3>
            <p lang="en">{q.alternative}</p>
          </section>}
          <section>
            <h3 className="notes-label">{t(q.core?.length ? "english.core" : "english.keywords")}</h3>
            {q.core?.map(item => <p key={item}>{item}</p>)}
            <p lang="en">{q.hint}</p>
          </section>
          <p className="notes-reference" lang="zh-CN">{q.explanation} {q.note}</p>
        </div>
      </M3eExpansionPanel>
    </div>}
  </div>;
}
