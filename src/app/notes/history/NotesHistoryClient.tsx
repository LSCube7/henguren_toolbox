"use client";

import { useRouter } from "next/navigation";
import { Dialog } from "@/app/components/Dialog";
import { localizePath } from "@/lib/localized-routing";
import { createNotesReplay } from "@/lib/notes-progress";
import { PageHeader } from "@/app/components/PageHeader";
import { TextField } from "@/app/components/TextField";
import { MaterialIcon } from "@/app/components/MaterialIcon";
import { M3eFormField } from "@m3e/react/form-field";
import { M3eAutocomplete, type M3eAutocompleteElement } from "@m3e/react/autocomplete";
import { M3eAppBar } from "@m3e/react/app-bar";
import { M3eIconButton } from "@m3e/react/icon-button";
import { SelectField } from "@/app/components/SelectField";
import { M3eOption } from "@m3e/react/option";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { M3eList, M3eListItem, M3eListOption, M3eSelectionList, type M3eSelectionListElement } from "@m3e/react/list";
import { M3eLinearProgressIndicator } from "@m3e/react/progress-indicator";

import { notesResultsPath, notesReviewPath } from "@/lib/notes-navigation";
import { useLocationHash } from "@/lib/use-location-hash";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { AppLocale, MessageKey } from "@/i18n/config";
import { notesSyncEvent, readNotesProgress, saveNotesSession } from "@/lib/client-notes-progress";
import {
  buildNotesHistory,
  filterNotesHistory,
  normalizeNotesSearch,
  notesHistoryWorks,
  type NotesHistoryEntry,
  type NotesHistoryView
} from "@/lib/notes-history";
import type { NotesAttempt, NotesPracticeMode } from "@/lib/notes-types";
import { useI18n } from "../../i18n/AppI18nProvider";
import { NotesNavButton } from "../NotesLink";
import { NotesModeGroup } from "../NotesModeGroup";
import { NotesExplanation, NotesSentence } from "../NotesQuestionCard";

const ALL_FILTER = "__all__";
const historyFilterVariant = "outlined";
const compactHistory = "(max-width: 799px)";

function setHistoryEntry(entry: string | null, push = false) {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (entry) fragment.set("entry", entry);
  else fragment.delete("entry");
  url.hash = fragment.toString();
  if (url.href === window.location.href) return;
  if (push) window.history.pushState({ notesHistoryDetail: true }, "", url);
  else window.history.replaceState(null, "", url);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

function selectedValue(event: Event) {
  const value = (event.currentTarget as M3eSelectionListElement).value;
  return typeof value === "string" ? value : null;
}

function valueFrom(event: Event) {
  return (event.currentTarget as HTMLElement & { value: string }).value;
}

function formatDate(value: string, locale: AppLocale) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function statusKey(attempt: NotesAttempt): MessageKey {
  if (attempt.mode === "choice") return attempt.correct ? "notes.historyStatusCorrect" : "notes.historyStatusIncorrect";
  if (attempt.rating === "remembered") return "notes.historyStatusRemembered";
  if (attempt.rating === "uncertain") return "notes.historyStatusUncertain";
  return "notes.historyStatusForgotten";
}

function modeKey(entry: NotesHistoryEntry): MessageKey {
  return entry.mode === "choice" ? "notes.historyModeChoice" : "notes.historyModeRecall";
}

function HistoryRow({ entry, selected }: { entry: NotesHistoryEntry; selected: boolean }) {
  const { t } = useI18n();
  return (
    <M3eListOption value={entry.key} selected={selected}>
      <span lang="zh-CN">{entry.question.target.text}</span>
      <span slot="supporting-text">
        <span lang="zh-CN">{entry.question.title}</span> · {t(modeKey(entry))}
      </span>
      <span slot="trailing">{t(entry.status === "pending" ? "notes.historyStatusPending" : "notes.historyStatusResolved")}</span>
    </M3eListOption>
  );
}

function WorkFilter({ works, value, onChange }: {
  works: { id: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const autocomplete = useRef<M3eAutocompleteElement>(null);
  const all = t("notes.historyWorkAll");
  const label = works.find((work) => work.id === value)?.label ?? all;

  // Keep the editable query intact while typing, but sync external resets.
  useEffect(() => {
    if (input.current && input.current.value !== label) input.current.value = label;
  }, [label]);

  return (
    <div>
      <M3eFormField className="notes-history-work-field" variant={historyFilterVariant} hideSubscript="always">
        <label slot="label" htmlFor={inputId}>{t("notes.historyWorkFilter")}</label>
        <input ref={input} id={inputId} defaultValue={label}
          onFocus={(event) => event.currentTarget.select()} />
        <span slot="suffix" className="notes-history-work-arrow" aria-hidden="true" onClick={() => {
          input.current?.focus();
          input.current?.click();
        }}>
          <MaterialIcon name="arrow_drop_down" />
        </span>
      </M3eFormField>
      <M3eAutocomplete ref={autocomplete} htmlFor={inputId} required
        noDataLabel={t("notes.historyWorkNoMatches")} resultsLabel={(count) => t("notes.historyWorkMatches", { count })}
        filter={(option, term) => {
          const query = normalizeNotesSearch(term);
          return query === normalizeNotesSearch(label) || normalizeNotesSearch(option.label).includes(query);
        }}
        onChange={() => onChange(autocomplete.current?.value ?? ALL_FILTER)}>
        <M3eOption value={ALL_FILTER} selected={value === ALL_FILTER}>{all}</M3eOption>
        {works.map((work) => <M3eOption key={work.id} value={work.id} selected={value === work.id}>
          <span lang="zh-CN">{work.label}</span>
        </M3eOption>)}
      </M3eAutocomplete>
    </div>
  );
}

export function NotesHistoryClient() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [progress, setProgress] = useState<Awaited<ReturnType<typeof readNotesProgress>> | null>(null);
  const [starting, setStarting] = useState(false);
  const [confirmReplay, setConfirmReplay] = useState(false);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState(false);
  const fragment = new URLSearchParams(useLocationHash().slice(1));
  const selectedKey = fragment.get("entry");
  const linkedResult = fragment.get("result");
  const savedSession = progress?.session;
  const resultId = savedSession?.id === linkedResult && savedSession.index === savedSession.questions.length
    ? savedSession.id : null;
  const [selectedView, setView] = useState<NotesHistoryView>();
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<NotesPracticeMode | typeof ALL_FILTER>(ALL_FILTER);
  const [sort, setSort] = useState<"recent" | "difficulty">("recent");
  const [workFilter, setWorkFilter] = useState(ALL_FILTER);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<M3eSelectionListElement>(null);
  const previousEntry = useRef<string | null>(null);
  const readVersion = useRef(0);

  const refresh = useCallback(() => {
    const version = ++readVersion.current;
    void readNotesProgress()
      .then((value) => {
        if (version !== readVersion.current) return;
        setProgress(value);
        setError(false);
      })
      .catch(() => {
        if (version === readVersion.current) setError(true);
      })
      .finally(() => {
        if (version === readVersion.current) setReading(false);
      });
  }, []);

  useEffect(() => {
    void refresh();
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener(notesSyncEvent, refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      readVersion.current += 1;
      window.removeEventListener(notesSyncEvent, refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [refresh]);

  const entries = useMemo(() => buildNotesHistory(progress?.attempts ?? []), [progress]);
  const linkedEntry = entries.find((entry) => entry.key === selectedKey);
  const view = selectedView ?? (linkedResult || linkedEntry?.status === "resolved" ? "all" : "pending");
  const works = useMemo(() => notesHistoryWorks(entries, locale), [entries, locale]);
  const activeWorkFilter = workFilter !== ALL_FILTER && works.some((work) => work.id === workFilter) ? workFilter : ALL_FILTER;
  const visibleEntries = useMemo(
    () => filterNotesHistory(entries, {
      view,
      workId: activeWorkFilter === ALL_FILTER ? undefined : activeWorkFilter,
      mode: mode === ALL_FILTER ? undefined : mode,
      search,
      sort
    }),
    [activeWorkFilter, entries, mode, search, sort, view]
  );
  const hasFilters = Boolean(normalizeNotesSearch(search)) || mode !== ALL_FILTER || activeWorkFilter !== ALL_FILTER;
  const selectedEntry = visibleEntries.find((entry) => entry.key === selectedKey);
  const selectedAttempt = selectedEntry?.latestAttempt;
  const activeEntryKey = selectedEntry?.key ?? null;

  useEffect(() => {
    const previous = previousEntry.current;
    previousEntry.current = activeEntryKey;
    if (!window.matchMedia(compactHistory).matches || previous === activeEntryKey) return;
    if (activeEntryKey) {
      window.scrollTo({ top: 0, behavior: "instant" });
      const frame = requestAnimationFrame(() => detailHeadingRef.current?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    } else {
      const previousRow = listRef.current?.options.find((option) => option.value === previous);
      (previousRow ?? listHeadingRef.current)?.focus();
    }
  }, [activeEntryKey]);

  async function replay() {
    if (!progress || starting || !visibleEntries.length) return;
    setConfirmReplay(false);
    setStarting(true);
    try {
      const session = createNotesReplay(visibleEntries);
      await saveNotesSession(session, progress.session);
      const hash = new URLSearchParams({ replay: session.id });
      if (navigator.onLine) router.push(`/${locale}/notes#${hash}`);
      else window.location.assign(localizePath(locale, "/notes") + "#" + hash);
    } catch {
      setError(true);
      setStarting(false);
    }
  }

  function showAllHistory() {
    setSearch("");
    setMode(ALL_FILTER);
    setWorkFilter(ALL_FILTER);
    setView("all");
    listHeadingRef.current?.focus();
  }

  function returnToList() {
    if (window.history.state?.notesHistoryDetail === true) window.history.back();
    else setHistoryEntry(null);
  }

  function openEntry(entryKey: string) {
    if (entryKey === selectedKey) return;
    setHistoryEntry(entryKey, window.matchMedia(compactHistory).matches && !selectedKey);
  }

  return (
    <div className="notes-page notes-history-screen" data-detail-open={selectedEntry ? "true" : "false"}>
      <PageHeader current="nav.notes" title="notes.history" description="notes.historyHint" action={
        resultId ? <NotesNavButton path={notesResultsPath(resultId)}>{t("notes.historyReturnResults")}</NotesNavButton>
          : <NotesNavButton path="/notes">{t("notes.historyReturnPractice")}</NotesNavButton>
      } />
      {selectedEntry ? (
        <M3eAppBar className="notes-history-app-bar" size="small">
          <M3eIconButton slot="leading" aria-label={t("notes.historyBack")} title={t("notes.historyBack")} onClick={returnToList}>
            <MaterialIcon name="arrow_back" />
          </M3eIconButton>
          <h1 slot="title">{t("notes.historyDetail")}</h1>
        </M3eAppBar>
      ) : null}
      <div className="stack notes-history-page">
        {resultId && selectedEntry ? (
          <div className="notes-history-result-link">
            <NotesNavButton path={notesResultsPath(resultId)}>{t("notes.historyReturnResults")}</NotesNavButton>
          </div>
        ) : null}
        {error ? (
          <div className="notes-error" role="alert">
            <p>{t("notes.storageError")}</p>
            <M3eButton variant="text" disabled={reading} onClick={() => { setReading(true); void refresh(); }}>{t("notes.retry")}</M3eButton>
          </div>
        ) : null}
        {progress && progress.unavailable > 0 && !error ? (
          <div className="notes-error" role="status">
            <p>
              {t("notes.partialHistory", { count: progress.unavailable })}
              {progress.missing.length ? t("notes.missingWorks", { works: progress.missing.join(locale === "zh-CN" ? "、" : ", ") }) : null}
              {progress.needsUpdate ? t("notes.newerWorks") : null}
            </p>
            <M3eButton variant="text" disabled={reading} onClick={() => { setReading(true); void refresh(); }}>{t("notes.retry")}</M3eButton>
          </div>
        ) : null}
        {!progress && reading ? (
          <div role="status" className="stack">
            <M3eLinearProgressIndicator className="notes-loading-progress" mode="indeterminate" variant="wavy" aria-hidden="true" />
            <p className="helper-text">{t("notes.historyLoading")}</p>
          </div>
        ) : null}
        {progress ? (
          <div className="notes-history-layout" data-empty={!visibleEntries.length}>
            <section className="notes-history-list-panel stack" aria-labelledby="notes-history-list-title">
              <div className="notes-history-list-title">
                <h2 ref={listHeadingRef} tabIndex={-1} id="notes-history-list-title" className="card-title">{t("notes.historyListAria")}</h2>
                <p className="helper-text" aria-live="polite">{t("notes.historyCount", { count: visibleEntries.length })}</p>
              </div>
              <div className="stack notes-history-filters" role="group" aria-label={t("notes.historyFiltersAria")}>
                <TextField className="notes-history-search" type="search" hideSubscript label={t("notes.historySearch")} value={search}
                  onChange={(event) => setSearch(event.currentTarget.value)} />
                <NotesModeGroup<NotesHistoryView> label="notes.historyViewAria" value={view} onChange={setView}
                  options={[["pending", "notes.historyPendingView"], ["resolved", "notes.historyResolvedView"], ["all", "notes.historyAllView"]]} />
                <div className="notes-history-filter-fields">
                  <SelectField variant={historyFilterVariant} hideSubscript label={t("notes.practiceMode")} aria-label={t("notes.practiceMode")} value={mode} onInput={(event) => {
                    const value = valueFrom(event);
                    setMode(value === "recall" || value === "choice" ? value : ALL_FILTER);
                  }}>
                    <M3eOption value={ALL_FILTER}>{t("notes.historyModeAll")}</M3eOption>
                    <M3eOption value="recall">{t("notes.historyModeRecall")}</M3eOption>
                    <M3eOption value="choice">{t("notes.historyModeChoice")}</M3eOption>
                  </SelectField>
                  <SelectField variant={historyFilterVariant} hideSubscript label={t("notes.historySort")} aria-label={t("notes.historySort")} value={sort}
                    onInput={(event) => setSort(valueFrom(event) === "difficulty" ? "difficulty" : "recent")}>
                    <M3eOption value="recent">{t("notes.historySortRecent")}</M3eOption>
                    <M3eOption value="difficulty">{t("notes.historySortDifficulty")}</M3eOption>
                  </SelectField>
                </div>
                <WorkFilter works={works} value={activeWorkFilter} onChange={setWorkFilter} />
              </div>
              {visibleEntries.length ? (
                <M3eButton variant="filled" disabled={starting || reading || error} onClick={() => {
                  if (savedSession && savedSession.index < savedSession.questions.length) setConfirmReplay(true);
                  else void replay();
                }}>{t("notes.replayFiltered", { count: visibleEntries.length })}</M3eButton>
              ) : null}
              <Dialog open={confirmReplay} onCancel={() => setConfirmReplay(false)} onClosed={() => setConfirmReplay(false)}>
                <span slot="header">{t("notes.replaceRound")}</span>
                <p>{t("notes.replaceRoundHint")}</p>
                <div slot="actions">
                  <M3eButton variant="text" onClick={() => setConfirmReplay(false)}>{t("common.cancel")}</M3eButton>
                  <M3eButton variant="filled" disabled={starting || !visibleEntries.length} onClick={() => void replay()}>
                    {t("notes.replayFiltered", { count: visibleEntries.length })}
                  </M3eButton>
                </div>
              </Dialog>
              <M3eSelectionList ref={listRef} variant="segmented" hideSelectionIndicator aria-labelledby="notes-history-list-title"
                hidden={!visibleEntries.length} onChange={(event) => {
                  const key = selectedValue(event);
                  if (key) openEntry(key);
                }}>
                {visibleEntries.map((entry) => <HistoryRow key={entry.key} entry={entry} selected={entry.key === selectedKey} />)}
              </M3eSelectionList>
              {!visibleEntries.length ? (
                <M3eCard variant="outlined">
                  <div slot="content" className="notes-card-content">
                    <p>{t(entries.length === 0 && progress.unavailable ? "notes.noAvailableHistory" : entries.length === 0 ? "notes.historyEmpty"
                      : view === "pending" && !hasFilters ? "notes.historyNoPending" : "notes.historyFilteredEmpty")}</p>
                    {entries.length > 0 ? (
                      <M3eButton variant="text" onClick={showAllHistory}>{t("notes.historyShowAll")}</M3eButton>
                    ) : null}
                  </div>
                </M3eCard>
              ) : null}
            </section>
            {selectedEntry && selectedAttempt ? (
              <section key={selectedEntry.key} className="notes-history-detail-panel notes-content-enter" aria-labelledby="notes-history-detail-title">
                <M3eCard variant="filled">
                  <div slot="content" className="notes-card-content stack">
                    <p className="notes-label">
                      {t(modeKey(selectedEntry))} · {t(selectedEntry.status === "pending" ? "notes.historyStatusPending" : "notes.historyStatusResolved")}
                    </p>
                    <div className="stack">
                      <h2 ref={detailHeadingRef} id="notes-history-detail-title" tabIndex={-1} className="notes-question-title" lang="zh-CN">
                        {selectedAttempt.question.target.text}
                      </h2>
                      <NotesSentence question={selectedAttempt.question} />
                      <NotesExplanation question={selectedAttempt.question} attempt={selectedAttempt} />
                    </div>
                    {selectedEntry.status === "pending" ? (
                      <div className="notes-actions">
                        <NotesNavButton path={notesReviewPath(selectedEntry.mode, selectedEntry.question.workId)} variant="tonal">
                          {t("notes.historyPracticePending")}
                        </NotesNavButton>
                      </div>
                    ) : null}
                    <M3eExpansionPanel key={selectedEntry.key} className="notes-disclosure">
                      <span slot="header">{t("notes.historyAttemptTimeline")} · {selectedEntry.attempts.length}</span>
                      <div className="notes-reference">
                        <M3eList aria-label={t("notes.historyAttemptTimeline")}>
                          {[...selectedEntry.attempts].reverse().map((attempt) => (
                            <M3eListItem key={attempt.id}>
                              {t(statusKey(attempt))}
                              <time slot="supporting-text" dateTime={attempt.createdAt}>{formatDate(attempt.createdAt, locale)}</time>
                            </M3eListItem>
                          ))}
                        </M3eList>
                      </div>
                    </M3eExpansionPanel>
                  </div>
                </M3eCard>
              </section>
            ) : visibleEntries.length ? (
              <p className="helper-text notes-history-placeholder">{t("notes.historySelectPrompt")}</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
