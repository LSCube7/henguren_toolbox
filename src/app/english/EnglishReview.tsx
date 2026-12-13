"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { M3eLinearProgressIndicator } from "@m3e/react/progress-indicator";
import { PageHeader } from "@/app/components/PageHeader";
import { TextField } from "@/app/components/TextField";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { chapters, modes, topics, type Round, type Question } from "@/lib/english-quiz";
import { loadEnglishHistory } from "@/lib/client-english-packs";
import { all, filteredEntries, groupByMode, initialFilters, replayGroups, reviewEntries, type ReviewEntry, type ReviewFilters } from "@/lib/english-review";
import { Picker } from "./EnglishSetup";

const pageSize = 15;
const grades = ["review","no","maybe","yes"] as const;

function ReviewItem({ entry }: { entry: ReviewEntry }) {
  const { t, locale } = useI18n();
  const q = entry.question;
  return <M3eExpansionPanel className="notes-disclosure english-review-item">
    <div slot="header" className="english-review-heading">
      <span>{q?.prompt ?? entry.ref.id}</span>
      <span className="notes-label">{t(`english.${entry.mode}`)} · {t(`english.${entry.grade}`)} · {t("english.attempts",{n:entry.attempts.length})}</span>
    </div>
    <div className="english-explanation">
      {q && <p>{q.prompt}</p>}
      {entry.mode === "structure" && q?.frame && <p lang="en">{q.frame}</p>}
      <p className="helper-text">{entry.chapters.map(c => c.title).join(" · ")} · v{entry.ref.version}</p>
      {q ? <div className="notes-feedback">
        <p>{q.answer}</p>
        {q.sample && <p lang="en">{q.sample}</p>}
        {q.alternative && <p lang="en">{q.alternative}</p>}
        {q.explanation && <p>{q.explanation}</p>}
      </div> : <p>{t("english.archive")}</p>}
      <ol className="english-attempts">
        {entry.attempts.map(({ response:r, roundId }) => <li key={roundId}>
          <strong>{t(`english.${r.grade}`)}</strong> · <time>{new Date(r.time).toLocaleString(locale)}</time>
          {r.input && <p lang="en">{r.input.join(" · ")}</p>}
          {r.choice != null && <p>{t("notes.chosen",{text:q?.options?.[r.choice] ?? "—"})}</p>}
          {r.correct && r.correct.length > 1 && <p>{r.correct.map((ok,i) =>
            t("english.slot",{n:i+1})+" "+t(ok?"notes.correct":"notes.incorrect")).join(" · ")}</p>}
        </li>)}
      </ol>
    </div>
  </M3eExpansionPanel>;
}

export function EnglishReview({ rounds, filters, setFilters, busy, start, back, message }: {
  rounds: Round[]; filters: ReviewFilters; setFilters: (f: ReviewFilters) => void; busy: boolean;
  start: (groups: ReturnType<typeof replayGroups>) => void; back: () => void; message: ReactNode;
}) {
  const { t } = useI18n();
  const [questions,setQuestions] = useState<Map<string,Question>>();
  const [revision,refresh] = useState(0);
  const [page,setPage] = useState(0);
  const summary = useRef<HTMLParagraphElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const nextPage = (index: number) => {
    setPage(index);
    summary.current?.focus({ preventScroll:true });
    summary.current?.scrollIntoView({ block:"start" });
  };
  useEffect(() => {
    let active = true;
    void loadEnglishHistory(rounds).then(result => { if (active) setQuestions(result.questions); });
    return () => { active = false; };
  },[rounds,revision]);
  const entries = useMemo(() => reviewEntries(rounds,questions ?? new Map()),[rounds,questions]);
  const rows = filteredEntries(entries,filters);
  const missing = entries.filter(e => !e.question).length;
  const available = rows.filter(e => e.question);
  const groupCount = groupByMode(available).length;
  const mastered = rows.filter(r => r.grade === "yes").length;
  const last = Math.max(0,Math.ceil(rows.length / pageSize)-1);
  const current = Math.min(page,last);
  const update = (patch: Partial<ReviewFilters>) => { setPage(0); setFilters({...filters,...patch}); };
  const listed = chapters.filter(c => filters.topic === all || c.topic === filters.topic);
  const pending = filteredEntries(entries,{...filters,concept:all,grade:"review"});
  const weak = [...new Set(pending.flatMap(e => e.concepts))];
  if (filters.concept !== all && !weak.includes(filters.concept)) weak.unshift(filters.concept);

  const mode = modes.find(m => m === filters.mode);
  const extra = [
    filters.topic, listed.find(c => c.id === filters.chapter)?.title,
    mode && t(`english.${mode}`), filters.concept
  ].filter(name => name && name !== all).join(" · ");
  const filtered = Boolean(extra || filters.search || filters.grade !== all);

  return <div className="notes-page english-page notes-panel-enter">
    <PageHeader current="nav.english" title="english.history" description="english.historyHint" action={
      <M3eButton variant="text" onClick={back} disabled={busy}>{t("english.return")}</M3eButton>
    } />
    <div className="notes-focus stack">
      {message}
      {!questions ? <M3eLinearProgressIndicator variant="wavy" mode="indeterminate" aria-label={t("notes.loading")} /> :
        !entries.length ? <p role="status">{t("english.historyEmpty")}</p> : <>
        {missing > 0 && <div className="notes-error" role="status">
          <p>{t("english.missing",{n:missing})}</p>
          <M3eButton variant="text" onClick={() => { setQuestions(undefined); refresh(n => n+1); }}>{t("notes.retry")}</M3eButton>
        </div>}
        <M3eCard variant="filled">
          <div className="notes-card-content stack" slot="content" inert={busy}>
            <div className="english-fields english-review-main">
              <TextField ref={search} type="search" hideSubscript label={t("english.historyFind")} value={filters.search}
                onChange={e => update({search:e.target.value})} />
              <Picker label={t("english.historyGrade")} value={filters.grade} options={[all,...grades]}
                display={s => { const g = grades.find(v => v === s); return g ? t(`english.${g}`) : t("english.all"); }}
                change={grade => update({grade,concept:all})} />
            </div>
            <M3eExpansionPanel className="notes-disclosure english-filters">
              <span slot="header" className="english-filter-title">
                {t("english.filters")}
                {extra && <span className="notes-label">{extra}</span>}
              </span>
              <div className="english-fields english-review-fields">
                <Picker label={t("english.section")} value={filters.topic} options={[all,...topics]}
                  display={s => s === all ? t("english.all") : s} change={topic => update({topic,chapter:all,concept:all})} />
                <Picker label={t("english.historyChapter")} value={filters.chapter} options={[all,...listed.map(c => c.id)]}
                  display={s => listed.find(c => c.id === s)?.title ?? t("english.all")} change={chapter => update({chapter,concept:all})} />
                <Picker label={t("notes.practiceMode")} value={filters.mode} options={[all,...modes]}
                  display={s => { const m = modes.find(v => v === s); return m ? t(`english.${m}`) : t("english.all"); }}
                  change={mode => update({mode,concept:all})} />
                <Picker label={t("english.weak")} value={filters.concept} options={[all,...weak]}
                  display={s => s === all ? t("english.all") : s} change={concept => update({ concept,grade:concept === all ? all : "review" })} />
              </div>
            </M3eExpansionPanel>
            <div className="notes-progress-line">
              <div className="english-review-summary">
                <p role="status" className="notes-label" tabIndex={-1} ref={summary}>
                  {t("english.summary",{n:rows.length,yes:mastered,pending:rows.length-mastered})}
                </p>
                {groupCount > 1 && <p className="notes-label">{t("english.grouped",{n:groupCount})}</p>}
              </div>
              <div className="notes-actions english-primary">
                {filtered && <M3eButton variant="text" size="small" onClick={() => {
                  update(initialFilters);
                  search.current?.focus();
                }}>{t("english.reset")}</M3eButton>}
                {available.length > 0 && <M3eButton variant="filled" disabled={busy}
                  onClick={() => start(replayGroups(available))}>{t("english.replay",{n:available.length})}</M3eButton>}
              </div>
            </div>
          </div>
        </M3eCard>
        {rows.length === 0 && <p role="status">{t("english.noMatches")}</p>}
        {rows.slice(current*pageSize,(current+1)*pageSize).map(entry => <ReviewItem key={entry.key} entry={entry} />)}
        {last > 0 && <div className="notes-progress-line">
          <M3eButton variant="text" disabled={!current} onClick={() => nextPage(current-1)}>{t("english.prev")}</M3eButton>
          <span>{current+1} / {last+1}</span>
          <M3eButton variant="text" disabled={current === last} onClick={() => nextPage(current+1)}>{t("english.nextPage")}</M3eButton>
        </div>}
      </>}
    </div>
  </div>;
}
