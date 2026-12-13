"use client";

import { Dialog } from "@/app/components/Dialog";
import { PageLoading } from "@/app/components/PageLoading";
import { PageHeader } from "@/app/components/PageHeader";
import { SelectField } from "@/app/components/SelectField";
import { M3eOption } from "@m3e/react/option";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eFilterChip } from "@m3e/react/chips";
import { M3eDivider } from "@m3e/react/divider";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { M3eList, M3eListItem } from "@m3e/react/list";

import { notesHistoryPath, replaceNotesResult } from "@/lib/notes-navigation";
import { useLocationHash } from "@/lib/use-location-hash";
import { useEffect, useRef, useState } from "react";
import manifest from "@/assets/js/notes/manifest.json";
import { cacheNotesPacks, loadPracticePacks, readNotesCacheStates, type NotesDownloadProgress } from "@/lib/client-notes-data";
import { NotesVersionError, notesSyncEvent, advanceNotesSession, readNotesPractice, saveNotesSession, submitNotesAnswer, submitNotesRecall, type NotesPracticeState } from "@/lib/client-notes-progress";
import { hasNotesChoices, pickNotesQuestions } from "@/lib/notes-quiz";
import { notesScope } from "@/lib/notes-sync";
import type { NotesAttempt, NotesManifestEntry, NotesPracticeMode, NotesRecallRating } from "@/lib/notes-types";
import type { MessageKey } from "@/i18n/config";
import { useI18n } from "../i18n/AppI18nProvider";
import { createNotesReplay, notesModeAt, notesAttemptId, isNotesAttemptPending } from "@/lib/notes-progress";
import { MaterialIcon } from "@/app/components/MaterialIcon";
import { NotesLink, NotesNavButton } from "./NotesLink";
import { NotesModeGroup } from "./NotesModeGroup";
import { NotesQuestionCard } from "./NotesQuestionCard";
import { NotesProgressIndicator } from "./NotesProgressIndicator";
import { transitionNotes } from "./notes-motion";

const entries: NotesManifestEntry[] = manifest;
const bookOrder = ["required-upper", "required-lower", "selective-upper", "selective-middle", "selective-lower"];
const books = [...new Map(entries.map((entry) => [entry.bookId, entry.book])).entries()]
  .sort(([left], [right]) => bookOrder.indexOf(left) - bookOrder.indexOf(right));
const defaultSelection: string[] = [];
const selectionsByWork = new Map(entries.map(({ id }) => [id, [id]]));

function DownloadStatus({ progress }: { progress: NotesDownloadProgress | null }) {
  const { t } = useI18n();
  if (!progress) return <span role="status" className="helper-text">{t("notes.preparing")}</span>;
  const percent = Math.floor(100 * progress.received / progress.total);
  const label = t("notes.downloading");
  return (
    <div className="notes-download">
      <span className="helper-text">{percent === 100 ? t("notes.verifying") : label}</span>
      <span className="notes-label" aria-hidden="true">{percent}%</span>
      <NotesProgressIndicator label={label} max={100} value={percent} live finished={false} />
    </div>
  );
}

export function NotesClient() {
  const { t } = useI18n();
  const fragment = new URLSearchParams(useLocationHash().slice(1));
  const reviewMode = fragment.get("review");
  const reviewMethod = reviewMode === "recall" || reviewMode === "choice" ? reviewMode : null;
  const reviewPack = reviewMethod ? entries.find((entry) => entry.id === fragment.get("work")) : undefined;

  const [selectedBook, setBookId] = useState<string>();
  const [selectedWorks, setSelectedIds] = useState<string[]>();
  const [count, setCount] = useState("10");
  const [selectedMethod, setPracticeMode] = useState<NotesPracticeMode>();
  const [selectedScope, setMode] = useState<"all" | "wrong">();
  const bookId = selectedBook ?? reviewPack?.bookId ?? bookOrder[0];
  const startingIds = (reviewPack && selectionsByWork.get(reviewPack.id)) ?? defaultSelection;
  const selectedIds = selectedWorks ?? startingIds;
  const practiceMode = selectedMethod ?? reviewMethod ?? "recall";
  const mode = selectedScope ?? (reviewMethod ? "wrong" : "all");
  const [practice, setPractice] = useState<NotesPracticeState | null>(null);
  const progress = practice?.progress;
  const stored = practice?.stored;
  const [loading, setLoading] = useState<"start" | "resume" | "cache" | null>(null);
  const [download, setDownload] = useState<NotesDownloadProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [replaceSessionId, setReplaceSessionId] = useState<string | null>(null);
  const [screen, setScreen] = useState<"select" | "practice">("select");
  const [error, setError] = useState<MessageKey | "">("");
  const [notice, setNotice] = useState<MessageKey | "">("");
  const [cacheStates, setCacheStates] = useState<Record<string, string>>({});
  const [reload, setReload] = useState(0);
  const setupHeading = useRef<HTMLHeadingElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const restoreSetupFocus = useRef(false);
  const selectedEntries = entries.filter((entry) => selectedIds.includes(entry.id));

  const openSession = screen === "practice" || (fragment.get("replay") ?? fragment.get("result") ?? false);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const value = await readNotesPractice(openSession);
        if (!active) return;
        setPractice(value);
        setError((key) => key === "notes.versionError" || key === "notes.storageError" ? "" : key);
      } catch (error) {
        if (active) setError(error instanceof NotesVersionError ? "notes.versionError" : "notes.storageError");
      }
    }
    void refresh();
    window.addEventListener(notesSyncEvent, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener(notesSyncEvent, refresh);
    };
  }, [openSession, reload]);

  // Reading Cache Storage is local only. Selecting a work never fetches it.
  useEffect(() => {
    if (screen !== "select") return;
    let active = true;
    const selected = entries.filter((entry) => selectedIds.includes(entry.id));
    void readNotesCacheStates(selected).then((states) => {
      if (active) setCacheStates(states);
    });
    return () => { active = false; };
  }, [selectedIds, screen, reload]);

  const { practiced, pendingIds, pendingWorks } = notesScope(stored, selectedEntries, practiceMode);
  const recallInScope = selectedEntries.reduce((total, entry) => total + entry.questionCount, 0);
  const totalInScope = practiceMode === "recall" ? recallInScope : selectedEntries.reduce(
    (total, entry) => total + (entry.choiceCount ?? entry.questionCount), 0
  );
  const session = progress?.session;
  const current = session?.questions[session.index];
  const sessionAttempts = (progress?.attempts ?? []).filter((a) => a.sessionId === session?.id);
  const currentId = session && current ? notesAttemptId(session) : null;
  const currentAttempt = sessionAttempts.find((a) => a.id === currentId);
  const pendingAttempts = sessionAttempts.filter(isNotesAttemptPending);

  const hasLinkedResult = session?.id === fragment.get("result") && !current;
  const isReplay = session?.id === fragment.get("replay");
  const activeSession = screen === "practice" || hasLinkedResult || isReplay ? session : undefined;
  const showingResults = Boolean(activeSession && !current);
  const savedSession = stored?.session;
  const unfinished = savedSession && savedSession.index < savedSession.questions.length ? savedSession : null;

  useEffect(() => {
    if (showingResults) {
      window.scrollTo({ top: 0, behavior: "instant" });
      resultsHeading.current?.focus({ preventScroll: true });
    } else if (screen === "select" && restoreSetupFocus.current) {
      window.scrollTo({ top: 0, behavior: "instant" });
      setupHeading.current?.focus({ preventScroll: true });
      restoreSetupFocus.current = false;
    }
  }, [screen, showingResults, isReplay]);

  function returnToSetup() {
    void transitionNotes(() => {
      replaceNotesResult(null);
      restoreSetupFocus.current = true;
      setScreen("select");
    });
  }

  function requestStart() {
    if (unfinished) setReplaceSessionId(unfinished.id);
    else void start();
  }

  function changeSelection(ids: string[]) {
    setSelectedIds(ids);
    setNotice("");
    setError((key) => key === "notes.loadError" ? "" : key);
  }

  function finishLoading() {
    setLoading(null);
    setDownload(null);
    setBusy(false);
  }

  async function resume() {
    if (!unfinished || busy) return;
    setBusy(true); setLoading("resume"); setError(""); setNotice("");
    try {
      const resumed = await readNotesPractice(unfinished.id, setDownload);
      if (!resumed.progress.session) throw new Error("NOTES_SESSION_CHANGED");
      await transitionNotes(() => {
        setPractice(resumed);
        setScreen("practice");
      });
    } catch (error) {
      setError(error instanceof NotesVersionError ? "notes.versionError" : "notes.storageError");
    } finally { finishLoading(); }
  }

  async function start(retry?: NotesAttempt[]) {
    if (!stored || busy || (!retry && !selectedEntries.length)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      let round;
      if (retry) {
        round = createNotesReplay(retry);
      } else {
        setLoading("start");
        const requested = mode === "wrong" ? selectedEntries.filter((entry) => pendingWorks.has(entry.id)) : selectedEntries;
        let packs;
        try {
          packs = await loadPracticePacks(requested, setDownload);
        } catch {
          setError("notes.loadError");
          setCacheStates(await readNotesCacheStates(selectedEntries));
          return;
        }
        const pool = packs.flatMap((pack) => pack.questions).filter((question) =>
          (practiceMode === "recall" || hasNotesChoices(question)) && (mode === "all" || pendingIds.has(question.id))
        );
        const now = new Date().toISOString();
        round = {
          id: crypto.randomUUID(), mode: practiceMode, index: 0, createdAt: now, updatedAt: now,
          questions: pickNotesQuestions(pool, count === "all" ? pool.length : Number(count))
        };
      }
      if (!round.questions.length) { setNotice("notes.empty"); return; }
      const saved = await saveNotesSession(round, stored.session);
      await transitionNotes(() => {
        replaceNotesResult(null);
        setPractice(saved);
        setScreen("practice");
      });
    } catch (error) {
      setError(error instanceof NotesVersionError ? "notes.versionError" : "notes.storageError");
    } finally { finishLoading(); }
  }

  async function submit(optionId: string) {
    if (!session || !current || busy) return;
    setBusy(true); setError("");
    try { setPractice(await submitNotesAnswer(session.id, current.id, optionId)); }
    catch { setError("notes.storageError"); }
    finally { setBusy(false); }
  }

  async function recall(rating: NotesRecallRating) {
    if (!session || !current || busy) return;
    setBusy(true); setError("");
    try { setPractice(await submitNotesRecall(session.id, current.id, rating)); }
    catch { setError("notes.storageError"); }
    finally { setBusy(false); }
  }

  async function next() {
    if (!session || busy) return;
    setBusy(true); setError("");
    try {
      const advanced = await advanceNotesSession(session.id, session.index);
      if (advanced.progress.session?.index === session.questions.length) {
        await transitionNotes(() => {
          replaceNotesResult(session.id);
          setPractice(advanced);
        });
      } else {
        setPractice(advanced);
      }
    } catch { setError("notes.storageError"); }
    finally { setBusy(false); }
  }

  async function cacheSelected() {
    if (busy || !selectedEntries.length) return;
    setBusy(true); setLoading("cache"); setNotice("");
    try {
      const result = await cacheNotesPacks(selectedEntries, setDownload);
      setNotice(result.failed ? "notes.cacheError" : "notes.cacheSuccess");
      setCacheStates(await readNotesCacheStates(selectedEntries));
      if (!result.failed) setError((key) => key === "notes.loadError" ? "" : key);
    } catch { setNotice("notes.cacheError"); }
    finally { finishLoading(); }
  }

  const messages = (
    <>
      {error ? (
        <div className="notes-error" role="alert">
          <p>{t(error)}</p>
          <M3eButton variant="text" disabled={busy} onClick={() => {
            if (error === "notes.loadError") requestStart();
            else { setError(""); setReload((value) => value + 1); }
          }}>
            {t("notes.retry")}
          </M3eButton>
        </div>
      ) : null}
      {notice ? <p className="helper-text" role="status">{t(notice)}</p> : null}
    </>
  );

  if (!progress && !error) return <PageLoading label={t("notes.loading")} />;

  if (activeSession) {
    const total = activeSession.questions.length;
    const currentMode = notesModeAt(activeSession);
    const choiceCount = sessionAttempts.filter((attempt) => attempt.mode === "choice").length;
    const correctCount = sessionAttempts.filter((attempt) => attempt.mode === "choice" && attempt.correct).length;
    const progressText = t("notes.position", { current: Math.min(activeSession.index + 1, total), total });

    return (
      <div className="notes-focus notes-practice stack">
        <h1 className="sr-only">{t("nav.notes")}</h1>
        <div className="notes-progress stack">
          <div className="notes-progress-line">
            <div>
              <p className="notes-label">{t(!current && choiceCount && choiceCount < total ? "notes.mixed" : currentMode === "recall" ? "notes.historyModeRecall" : "notes.choiceMode")}</p>
              <p className="notes-progress-position">{current ? progressText : t("notes.complete")}</p>
            </div>
            {current ? <M3eButton variant="text" disabled={busy} onClick={returnToSetup}>{t("notes.exit")}</M3eButton> : null}
          </div>
          <NotesProgressIndicator
            key={activeSession.id}
            label={t("notes.sessionProgress")}
            max={total}
            value={Math.min(activeSession.index + Number(Boolean(currentAttempt)), total)}
            finished={showingResults}
          />
        </div>
        {messages}
        {current ? (
          <NotesQuestionCard
            key={activeSession.id}
            question={current}
            mode={currentMode}
            attempt={currentAttempt}
            busy={busy}
            onRecall={(rating) => void recall(rating)}
            onSubmit={(id) => void submit(id)}
            onNext={() => void next()}
            last={activeSession.index + 1 === total}
          />
        ) : (
          <section className="notes-panel-enter" aria-labelledby="notes-results-heading">
            <M3eCard variant="filled">
              <div slot="content" className="notes-card-content stack">
                <h2 ref={resultsHeading} tabIndex={-1} className="notes-card-title" id="notes-results-heading">
                  {t("notes.results")}
                </h2>
                {choiceCount > 0 ? (
                  <>
                    <p className="notes-score">{Math.round(correctCount / choiceCount * 100)}%</p>
                    <p>{t("notes.resultCount", { correct: correctCount, total: choiceCount })}</p>
                    <p className="helper-text">{t("notes.learningScore")}</p>
                  </>
                ) : null}
                {choiceCount < total ? (
                  <div className="stack">
                    <p className="helper-text">{t("notes.recallResult")}</p>
                    <dl className="notes-recall-summary">
                      {(["remembered", "uncertain", "forgotten"] as const).map((rating) => (
                        <div key={rating}>
                          <dt>{t(`notes.rating.${rating}`)}</dt>
                          <dd>{sessionAttempts.filter((attempt) => attempt.mode === "recall" && attempt.rating === rating).length}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ) : null}
                {pendingAttempts.length ? (
                  <M3eList variant="segmented" aria-label={t("notes.modeWrong")}>
                    {pendingAttempts.map((attempt) => (
                      <M3eListItem key={attempt.id}>
                        <NotesLink path={notesHistoryPath(activeSession.id, attempt)}><span lang="zh-CN">{attempt.question.target.text}</span></NotesLink>
                        <span slot="trailing">{attempt.mode === "recall" ? t(`notes.rating.${attempt.rating}`) : t("notes.incorrect")}</span>
                      </M3eListItem>
                    ))}
                  </M3eList>
                ) : null}
                <div className="notes-actions">
                  {pendingAttempts.length ? (
                    <>
                      <M3eButton variant="filled" disabled={busy} onClick={() => void start(pendingAttempts)}>
                        {t("notes.retryWrong")}
                      </M3eButton>
                      <M3eButton variant="text" disabled={busy} onClick={returnToSetup}>{t("notes.historyReturnPractice")}</M3eButton>
                    </>
                  ) : (
                    <M3eButton variant="filled" disabled={busy} onClick={returnToSetup}>{t("notes.historyReturnPractice")}</M3eButton>
                  )}
                  <NotesNavButton path={notesHistoryPath(activeSession.id)}>{t("notes.historyOpen")}</NotesNavButton>
                </div>
              </div>
            </M3eCard>
          </section>
        )}
      </div>
    );
  }

  const available = mode === "wrong" ? pendingIds.size : totalInScope;
  const roundSize = count === "all" ? available : Math.min(Number(count), available);
  const bookEntries = entries.filter((entry) => entry.bookId === bookId);
  const allSelected = bookEntries.every((entry) => selectedIds.includes(entry.id));

  return (
    <div className="notes-page notes-panel-enter">
      <PageHeader current="nav.notes" title="nav.notes" description="notes.description" action={
        <NotesNavButton path="/notes/history" variant="tonal">
          <span slot="icon" className="notes-history-button-icon"><MaterialIcon name="history" /></span>
          {t("notes.historyOpen")}
        </NotesNavButton>
      } />
      <div className="notes-focus stack">
        {messages}
        {unfinished ? (
          <div className="notes-resume">
            <p className="helper-text">
              {t((unfinished.modes?.[unfinished.index] ?? unfinished.mode) === "recall" ? "notes.historyModeRecall" : "notes.choiceMode")}
              {" · "}
              {t("notes.position", { current: unfinished.index + 1, total: unfinished.questions.length })}
            </p>
            <M3eButton variant="filled" disabled={busy} onClick={() => void resume()}>
              {t("notes.resume")}
            </M3eButton>
            {loading === "resume" ? <DownloadStatus progress={download} /> : null}
          </div>
        ) : null}
        <section aria-labelledby="notes-setup-heading">
          <M3eCard variant="filled">
            <div slot="content" className="notes-card-content stack">
              <div className="spread">
                <h2 className="notes-card-title" id="notes-setup-heading" ref={setupHeading} tabIndex={-1}>
                  {t("notes.works")}
                </h2>
                {bookEntries.length > 1 ? (
                  <M3eButton variant="text" disabled={busy} onClick={() => changeSelection(allSelected ? [] : bookEntries.map((entry) => entry.id))}>
                    {t(allSelected ? "notes.clearSelection" : "notes.selectAll")}
                  </M3eButton>
                ) : null}
              </div>
              <div className="notes-selection-controls" inert={busy}>
                <SelectField variant="outlined" hideSubscript label={t("notes.book")} value={bookId} onInput={(event) => {
                  const id = (event.currentTarget as HTMLElement & { value: string }).value;
                  if (id === bookId) return;
                  setBookId(id);
                  changeSelection([]);
                }}>
                  {books.map(([id, book]) => <M3eOption key={id} value={id}><span lang="zh-CN">{book}</span></M3eOption>)}
                </SelectField>
                <div key={bookId} className="notes-actions notes-content-enter" role="group" aria-label={t("notes.works")}>
                  {bookEntries.map((entry) => {
                    const selected = selectedIds.includes(entry.id);
                    return (
                      <M3eFilterChip
                        key={entry.id}
                        selected={selected}
                        role="checkbox"
                        aria-checked={selected ? "true" : "false"}
                        onClick={() => changeSelection(selected ? selectedIds.filter((id) => id !== entry.id) : [...selectedIds, entry.id])}
                      >
                        <span lang="zh-CN">{entry.title}</span>
                      </M3eFilterChip>
                    );
                  })}
                </div>
              </div>
            </div>
          </M3eCard>
        </section>
        <section aria-labelledby="notes-options-heading">
          <M3eCard variant="filled">
            <div slot="content" className="notes-card-content stack">
              <h2 className="notes-card-title" id="notes-options-heading">{t("notes.practiceSettings")}</h2>
              <div className="notes-setup-options" inert={busy}>
                <div className="stack">
                  <p className="notes-label">{t("notes.practiceMode")}</p>
                  <NotesModeGroup<NotesPracticeMode> label="notes.practiceMode" value={practiceMode} onChange={setPracticeMode}
                    options={[["recall", "notes.historyModeRecall"], ["choice", "notes.choiceMode"]]} />
                </div>
                <div className="stack">
                  <p className="notes-label">{t("notes.setup")}</p>
                  <NotesModeGroup<"all" | "wrong"> label="notes.setup" value={mode} onChange={setMode}
                    options={[["all", "notes.modeAll"], ["wrong", "notes.modeWrong"]]} />
                </div>
                <SelectField variant="outlined" hideSubscript label={t("notes.count")} value={count} onInput={(event) => setCount((event.currentTarget as HTMLElement & { value: string }).value)}>
                  {["5", "10", "20", "all"].map((value) => <M3eOption key={value} value={value}>{value === "all" ? t("notes.allQuestions") : value}</M3eOption>)}
                </SelectField>
              </div>
              {practiceMode === "choice" && totalInScope < recallInScope ? (
                <p className="helper-text notes-content-enter">{t("notes.choiceCoverageHint")}</p>
              ) : null}
              <M3eDivider />
              <div className="notes-setup-summary">
                <div className="notes-setup-stats" role="status" aria-atomic="true">
                  {selectedEntries.length ? (
                    <>
                      {stored && !error ? (
                        <p key={`${practiceMode}-${mode}-${count}`} className="notes-progress-position notes-content-enter">{roundSize
                          ? t("notes.roundSize", { count: roundSize })
                          : t(mode === "wrong" ? "notes.noWrong" : "notes.empty")}</p>
                      ) : null}
                      <p className="helper-text">
                        {t("notes.coverage", { practiced: stored ? practiced : "—", total: totalInScope })}
                        {" · "}
                        {t("notes.pending", { count: stored ? pendingIds.size : "—" })}
                      </p>
                    </>
                  ) : <p className="helper-text">{t("notes.chooseWorks")}</p>}
                </div>
                <M3eButton variant={unfinished ? "tonal" : "filled"} disabled={busy || !stored || !available} onClick={requestStart}>
                  {t(unfinished ? "notes.startNew" : "notes.start")}
                </M3eButton>
                {loading === "start" ? <DownloadStatus progress={download} /> : null}
              </div>
            </div>
          </M3eCard>
        </section>
        <Dialog open={replaceSessionId !== null && replaceSessionId === unfinished?.id}
          onCancel={() => setReplaceSessionId(null)} onClosed={() => setReplaceSessionId(null)}>
          <span slot="header">{t("notes.startNew")}</span>
          <p>{t("notes.replaceRoundHint")}</p>
          <div slot="actions">
            <M3eButton variant="text" onClick={() => setReplaceSessionId(null)}>{t("common.cancel")}</M3eButton>
            <M3eButton variant="filled" disabled={busy || !available} onClick={() => {
              setReplaceSessionId(null);
              void start();
            }}>{t("notes.startNew")}</M3eButton>
          </div>
        </Dialog>
        <M3eExpansionPanel className="notes-disclosure">
          <span slot="header">{t("notes.offlineLibrary")}</span>
          <div className="notes-reference stack">
            <p className="helper-text">{t("notes.localOnly")}</p>
            {selectedEntries.map((entry) => (
              <p key={entry.id} className="helper-text">
                {entry.title} · {t(cacheStates[entry.id] === "cached" ? "notes.cached" : "notes.notCached")}
              </p>
            ))}
            <div className="notes-actions">
              <M3eButton variant="outlined" disabled={busy || !selectedEntries.length} onClick={() => void cacheSelected()}>{t("notes.cache")}</M3eButton>
              {loading === "cache" ? <DownloadStatus progress={download} /> : null}
            </div>
          </div>
        </M3eExpansionPanel>
      </div>
    </div>
  );
}
