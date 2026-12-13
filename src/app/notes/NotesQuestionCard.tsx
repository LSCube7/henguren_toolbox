"use client";

import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { M3eRadio, M3eRadioGroup, type M3eRadioGroupElement } from "@m3e/react/radio-group";
import { useEffect, useId, useRef, useState, type Ref } from "react";
import type { NotesAttempt, NotesPracticeMode, NotesQuestion, NotesRecallRating } from "@/lib/notes-types";
import { useI18n } from "@/app/i18n/AppI18nProvider";

const recallRatings = ["remembered", "uncertain", "forgotten"] as const;

export function NotesSentence({ question }: { question: NotesQuestion }) {
  const { sentence, target } = question;
  return (
    <p className="notes-sentence" lang="zh-CN">
      {sentence.slice(0, target.start)}<mark>{target.text}</mark>{sentence.slice(target.end)}
    </p>
  );
}

export function NotesExplanation({ question, attempt, mode = attempt?.mode ?? "recall", answerRef, answerId }: {
  question: NotesQuestion;
  attempt?: NotesAttempt;
  mode?: NotesPracticeMode;
  answerRef?: Ref<HTMLHeadingElement>;
  answerId?: string;
}) {
  const { t } = useI18n();
  const correct = mode === "choice" ? question.options?.find((option) => option.id === question.correctOptionId) : undefined;
  const incorrect = attempt?.mode === "choice" && !attempt.correct;
  const chosen = incorrect ? question.options?.find((option) => option.id === attempt.selectedOptionId) : undefined;
  const duplicate = question.definition.trim() === question.sourceNoteDefinition.trim();
  const rating = attempt?.mode === "choice"
    ? t(attempt.correct ? "notes.correct" : "notes.incorrect")
    : attempt ? t(`notes.rating.${attempt.rating}`) : null;
  const needsReview = incorrect || (attempt?.mode === "recall" && attempt.rating !== "remembered");

  return (
    <div className="notes-explanation stack">
      <div className="notes-feedback" data-needs-review={needsReview ? "true" : undefined}>
        {rating ? <p className="notes-label notes-content-enter">{rating}</p> : null}
        <h3 ref={answerRef} tabIndex={answerRef ? -1 : undefined} id={answerId} className="notes-answer">
          {t("notes.answer", { text: correct?.text ?? question.definition })}
        </h3>
        {chosen ? <p>{t("notes.chosen", { text: chosen.text })}</p> : null}
      </div>
      {chosen ? (
        <p lang="zh-CN">{chosen.explanation}</p>
      ) : null}
      <M3eExpansionPanel key={question.id} className="notes-disclosure">
        <span slot="header">{t("notes.definitionAndFootnote")}</span>
        <div className="notes-reference stack">
          {question.explanation !== question.definition ? <p lang="zh-CN">{question.explanation}</p> : null}
          {duplicate ? <p lang="zh-CN">〔{question.sourceNoteTerm}〕{question.sourceNoteDefinition}</p> : (
            <>
              <p><strong>{t("notes.definition")}</strong> <span lang="zh-CN">{question.definition}</span></p>
              <p><strong>{t("notes.footnote")}</strong> <span lang="zh-CN">〔{question.sourceNoteTerm}〕{question.sourceNoteDefinition}</span></p>
            </>
          )}
        </div>
      </M3eExpansionPanel>
      <p className="helper-text">{t("notes.source", { book: question.book, title: question.title, page: question.textbookPage })}</p>
    </div>
  );
}

export function NotesQuestionCard({ question, mode, attempt, busy, onSubmit, onRecall, onNext, last }: {
  question: NotesQuestion;
  mode: NotesPracticeMode;
  attempt?: NotesAttempt;
  busy: boolean;
  onSubmit: (optionId: string) => void;
  onRecall: (rating: NotesRecallRating) => void;
  onNext: () => void;
  last: boolean;
}) {
  const { t } = useI18n();
  const questionId = `${question.id}@${question.revision}@${mode}`;
  const [response, setResponse] = useState({ questionId, selected: "", revealed: false });
  if (response.questionId !== questionId) {
    setResponse({ questionId, selected: "", revealed: false });
  }
  const { selected, revealed } = response;
  const promptId = useId();
  const optionsId = useId();
  const feedbackId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLHeadingElement>(null);
  const radios = useRef<M3eRadioGroupElement>(null);
  const showAnswer = Boolean(attempt) || revealed;
  const savedAttemptId = attempt?.id;

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (showAnswer) {
        feedback.current?.focus();
      } else {
        window.scrollTo({ top: 0, behavior: "instant" });
        heading.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [questionId, showAnswer, savedAttemptId]);

  return (
    <section aria-labelledby={promptId}>
      <M3eCard variant="filled">
        <div slot="content" key={questionId} className="notes-card-content notes-question notes-content-enter">
          <h2 ref={heading} tabIndex={-1} id={promptId} className="notes-question-title">
            {t(question.promptKind === "sentence" ? "notes.sentencePrompt"
              : question.promptKind === "character" ? "notes.characterPrompt"
              : question.promptKind === "reference" ? "notes.referencePrompt" : "notes.prompt", { term: question.target.text })}
          </h2>
          <NotesSentence question={question} />

          {showAnswer ? (
            <section className="stack notes-content-enter" aria-labelledby={feedbackId}>
              <NotesExplanation question={question} attempt={attempt} mode={mode} answerRef={feedback} answerId={feedbackId} />
            </section>
          ) : mode === "choice" ? (
            <div className="stack">
              <p className="helper-text" id={optionsId}>{t("notes.choose")}</p>
              <M3eRadioGroup
                ref={radios}
                className="notes-options"
                aria-labelledby={optionsId}
                disabled={busy}
                onChange={() => setResponse({ ...response, selected: radios.current?.value ?? "" })}
              >
                {question.options?.map((option, index) => {
                  const label = String.fromCharCode(65 + index) + ". " + option.text;
                  return (
                    <label className="notes-option" key={option.id}>
                      <M3eRadio value={option.id} aria-label={label} lang="zh-CN" />
                      <span lang="zh-CN">{label}</span>
                    </label>
                  );
                })}
              </M3eRadioGroup>
            </div>
          ) : <p className="helper-text">{t("notes.recallHint")}</p>}

          {attempt ? (
            <div className="notes-actions notes-content-enter">
              <M3eButton variant="filled" disabled={busy} onClick={onNext}>{t(last ? "notes.results" : "notes.next")}</M3eButton>
            </div>
          ) : mode === "choice" ? (
            <div className="notes-actions">
              <M3eButton variant="filled" disabled={busy || !selected} onClick={() => onSubmit(selected)}>
                {t(busy ? "notes.saving" : "notes.submit")}
              </M3eButton>
            </div>
          ) : !revealed ? (
            <div className="notes-actions">
              <M3eButton variant="filled" disabled={busy} onClick={() => setResponse({ ...response, revealed: true })}>{t("notes.reveal")}</M3eButton>
            </div>
          ) : (
            <div className="stack notes-content-enter">
              <p id={optionsId}>{t("notes.rateHint")}</p>
              <div className="notes-ratings" role="group" aria-labelledby={optionsId}>
                {recallRatings.map((rating) => (
                  <M3eButton variant="tonal" size="small" key={rating} disabled={busy} onClick={() => onRecall(rating)}>
                    {t(`notes.rating.${rating}`)}
                  </M3eButton>
                ))}
              </div>
            </div>
          )}
        </div>
      </M3eCard>
    </section>
  );
}
