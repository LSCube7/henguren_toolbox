"use client";

import { useEffect, useRef, useState } from "react";
import { M3eButton } from "@m3e/react/button";
import { M3eRadio, M3eRadioGroup, type M3eRadioGroupElement } from "@m3e/react/radio-group";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { TextField } from "@/app/components/TextField";
import { useAnswerSubmission } from "@/app/components/useAnswerSubmission";
import { markSlots, mastery, selfAssessed, type Question, type Round, type ResponseRecord } from "@/lib/english-quiz";
import { EnglishRating } from "./EnglishRating";
import { useQuestionFocus } from "./useQuestionFocus";

export function EnglishQuestion({ round, question, submit, next, busy }: {
  round: Round; question: Question; submit: (record: ResponseRecord) => void; next: () => void; busy: boolean;
}) {
  const { t } = useI18n();
  const { cursor, mode, refs } = round;
  const q = question;
  const slots = mode === "choice" || selfAssessed(mode) ? [] : q.slots ?? [];
  const structure = mode === "structure";
  const [values,setValues] = useState(() => slots.map(() => ""));
  const [focusedSlot, setFocusedSlot] = useState<number>();
  const [choice,setChoice] = useState("");
  const [reveal,setReveal] = useState(false);
  const record = round.responses[cursor];
  const radios = useRef<M3eRadioGroupElement>(null);
  const showing = reveal || !!record;
  const detail = [q.usage, q.note, q.explanation].filter(Boolean).join(" ");
  const recalled = selfAssessed(mode);
  const isChoice = mode === "choice";
  const empty = values.findIndex(v => !v.trim());
  const submission = useAnswerSubmission(empty >= 0, busy || showing, confirmedBlank => {
    submit(markSlots(q, values, { confirmedBlank }));
  });
  const { promptId, heading, feedback, input } = useQuestionFocus<HTMLInputElement>(
    showing, busy || (recalled && !!record)
  );

  return <div className="notes-question notes-content-enter">
    <h2 id={promptId} className="notes-question-title" tabIndex={-1} ref={heading} lang={structure ? "en" : "zh-CN"}>
      {structure && <span className="english-frame" lang="zh-CN">{q.prompt}</span>}
      {(structure && q.frame ? q.frame : q.prompt).split("____").map((text, i) => <span key={i}>
        {i > 0 && <span className="english-blank" data-active={!showing && focusedSlot === i-1 || undefined}
          aria-label={t("english.slot",{n:i})}>{i}</span>}{text}
      </span>)}
    </h2>
    {!showing && <>
      {cursor === 0 && <p className="helper-text">{t(mode === "pattern" ? "english.patternHint" :
        recalled ? "english.recallHint" : isChoice ? "english.choiceHint" : structure ? "english.structureHint" :
        mode === "spell" ? "english.spellHint" : "english.formHint")}</p>}
      {isChoice && <M3eRadioGroup className="notes-options" ref={radios} disabled={busy}
        aria-label={t("english.choice")} onChange={() => setChoice(radios.current?.value ?? "")}>
        {refs[cursor].order?.map((option,i) => {
          const text = String.fromCharCode(65+i)+". "+q.options?.[option];
          return <label className="notes-option" key={option}>
            <M3eRadio value={String(option)} aria-label={text} lang="en" />
            <span lang="en">{text}</span>
          </label>;
        })}
      </M3eRadioGroup>}
      {slots.length>0 && <div className="english-fields">
        {slots.map((slot,i) => {
          const initials = [...new Set(slot.map(word => word[0]))].join(" / ");
          return <TextField key={i} ref={i===0 ? input : undefined} aria-describedby={i===0 ? promptId : undefined}
            hideSubscript label={(mode==="spell" ? t("english.entry") : t("english.slot",{n:i+1}))
              + (round.hints ? " · " + t("english.initial",{letters:initials}) : "")}
            value={values[i]} lang="en" maxLength={160} autoComplete="off" autoCapitalize="none"
            onFocus={() => setFocusedSlot(i)} onBlur={() => setFocusedSlot(undefined)}
            spellCheck={false} autoCorrect="off" disabled={busy}
            onChange={e => {
              submission.reset();
              setValues(values.map((v,j) => i===j ? e.target.value : v));
            }}
            onKeyDown={e => {
              if (submission.onKeyDown(e)) {
                const inputs = e.currentTarget.closest(".english-fields")?.querySelectorAll("input");
                inputs?.[empty].focus();
              }
            }} />;
        })}
      </div>}
      <div className="notes-actions english-primary">
        {recalled ? <M3eButton variant="filled" disabled={busy} onClick={() => setReveal(true)}>
          {t("notes.reveal")}
        </M3eButton> : isChoice ? <M3eButton variant="filled" disabled={busy || !choice}
          onClick={() => submit({ choice:Number(choice), time:Date.now(), grade:choice==="0" ? "yes" : "no" })}>
          {t("notes.submit")}
        </M3eButton> : <M3eButton variant="filled" disabled={busy} {...submission.buttonProps}>
          {t("notes.submit")}
        </M3eButton>}
      </div>
      {submission.confirming && <p className="notes-label" role="status">{t("common.blankConfirm")}</p>}
    </>}
    {showing && <div className="english-feedback notes-content-enter">
      {recalled ? <>
        <div className="notes-feedback">
          <h3 tabIndex={-1} className="notes-label" ref={feedback}>{t("english.expected")}</h3>
          <p className="notes-answer">{q.answer}</p>
          {q.sample && <p lang="en">{q.sample}</p>}
        </div>
        <EnglishRating round={round} busy={busy} next={next}
          rate={grade => submit({ grade, time: Date.now() })} />
      </> : record && <>
        <h3 tabIndex={-1} className="notes-answer" ref={feedback}>
          {t(record.grade==="yes" ? "notes.correct" : "notes.incorrect")}
        </h3>
        {record.input ? <>
          {record.input.map((v,i) => <div key={i} className="notes-feedback"
            data-needs-review={!record.correct?.[i] || undefined}>
            {slots.length > 1 && <span className="notes-label">
              {t("english.slot",{n:i+1})} · {t(record.correct?.[i] ? "notes.correct" : "notes.incorrect")}
            </span>}
            {record.correct?.[i] ? <strong lang="en">{v}</strong> : <>
              <p>{t("english.yours")}　{v.trim() ? <span lang="en">{v}</span> : t("common.unanswered")}</p>
              <p>{t("english.expected")}　<strong lang="en">{slots[i].join(" / ")}</strong></p>
            </>}
            {record.correct?.[i] && slots[i].length > 1 &&
              <p className="notes-label" lang="en">{slots[i].filter(a => a.toLowerCase() !== v.trim().toLowerCase()).join(" / ")}</p>}
          </div>)}
          {structure && <p lang="en">{q.sample}</p>}
          {mode === "spell" && record.grade === "no" && <p className="helper-text">{t("english.spellMark")}</p>}
        </> : <div className="notes-feedback" data-needs-review={record.grade!=="yes" || undefined}>
          {record.choice != null && record.grade==="no" && <p>{t("notes.chosen",{text:q.options?.[record.choice] ?? ""})}</p>}
          <p className="notes-answer">{isChoice ? q.options?.[0] : q.answer}</p>
        </div>}
        <div className="notes-actions english-primary">
          <M3eButton variant="filled" disabled={busy} onClick={next}>
            {t(cursor+1 === refs.length ? "notes.results" : "notes.next")}
          </M3eButton>
        </div>
      </>}
      {(detail || structure) && <M3eExpansionPanel className="notes-disclosure">
        <span slot="header">{t("english.more")}</span>
        <div className="english-explanation">
          {structure && <p>{q.answer}</p>}
          {detail && <p lang="zh-CN" className="notes-reference">{detail}</p>}
        </div>
      </M3eExpansionPanel>}
    </div>}
  </div>;
}

export function EnglishResults({ round, questions, exit, retry, busy, linked, review, nextGroup, nextMode }: {
  review: boolean; nextGroup?: () => void; nextMode?: Round["mode"];
  round: Round; questions: Question[]; exit: () => void; retry: (wrong: number[]) => void; busy: boolean; linked: boolean;
}) {
  const { t } = useI18n();
  const responses = round.responses;
  const wrong = responses.flatMap((r,i) => mastery(r)==="yes" ? [] : [i]);
  const yes = selfAssessed(round.mode) ? responses.length - wrong.length : responses.filter(r => r.grade==="yes").length;
  const maybe = responses.filter(r => mastery(r)==="maybe").length;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo({ top:0, behavior:"instant" });
    title.current?.focus({ preventScroll:true });
  },[]);
  return <div className="stack notes-content-enter">
    <h2 className="notes-card-title" tabIndex={-1} ref={title}>{t("notes.results")}</h2>
    <p className="notes-score">{selfAssessed(round.mode) ? t("english.pending",{n:wrong.length}) :
      Math.round(yes/responses.length*100)+"%"}</p>
    <p>{selfAssessed(round.mode) ? t("english.rating",{yes,maybe,no:wrong.length-maybe}) :
      t("english.stats",{n:yes,total:responses.length})}</p>
    <div className="notes-actions">
      {nextGroup && nextMode && <M3eButton variant="filled" disabled={busy} onClick={nextGroup}>
        {t("english.continueReplay",{mode:t(`english.${nextMode}`)})}
      </M3eButton>}
      {!!wrong.length && <M3eButton variant={nextGroup ? "tonal" : "filled"} disabled={busy} onClick={() => retry(wrong)}>{t("english.retry")}</M3eButton>}
      <M3eButton variant={wrong.length || nextGroup ? "text":"filled"} disabled={busy} onClick={exit}>{t(linked ? "english.back" : review ? "english.reviewBack" : "english.return")}</M3eButton>
    </div>
    <M3eExpansionPanel className="notes-disclosure">
      <span slot="header">{t("english.details")}</span>
      <ol className="english-results stack">
        {questions.map((q,i) => <li key={q.id}>
          <span lang="zh-CN">{q.prompt}</span> · {selfAssessed(round.mode) ? t(`english.${mastery(responses[i])}`)
            : t(responses[i].grade==="yes" ? "notes.correct" : "notes.incorrect")}
          {round.mode === "translate" && responses[i].input && <p lang="en">{responses[i].input?.[0]}</p>}
          <p className="helper-text">{round.mode === "structure" ? q.sample : q.answer}</p>
        </li>)}
      </ol>
    </M3eExpansionPanel>
  </div>;
}
