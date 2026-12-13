"use client";

import { useEffect, useRef, useState } from "react";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { PageHeader } from "@/app/components/PageHeader";
import { PageLoading } from "@/app/components/PageLoading";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { advance, respond, relatedRound, originalRound, resumable, type Round, type Question } from "@/lib/english-quiz";
import type { ReviewView } from "./EnglishRecords";
import type { RecordChange } from "@/lib/english-records";
import { readEnglish, saveEnglish, updateEnglishRecord, type EnglishSession } from "@/lib/client-english";
import { loadRound, type Progress } from "@/lib/client-english-packs";
import { NotesProgressIndicator } from "../notes/NotesProgressIndicator";
import { transitionNotes } from "../notes/notes-motion";
import { learningChangeEventKey } from "@/lib/client-learning-storage";
import { initialFilters } from "@/lib/english-review";
import { EnglishReview } from "./EnglishReview";
import { EnglishTranslation } from "./EnglishTranslation";
import { EnglishSetup, defaults } from "./EnglishSetup";
import { EnglishQuestion, EnglishResults } from "./EnglishQuestion";

import { Download } from "./Download";
import { EnglishPrint } from "./EnglishPrint";
import type { Item } from "@/lib/english-print";

type Active = { round: Round; questions: Question[] };
type Failure = "readError" | "saveError" | "stale" | "downloadError";

export function EnglishClient() {
  const { t } = useI18n();
  const [settings,setSettings] = useState(defaults);
  const [data,setData] = useState<EnglishSession>();
  const [active,setActive] = useState<Active>();
  const [error,setError] = useState<Failure>();
  const [busy,setBusy] = useState(false);
  const [progress,setProgress] = useState<Progress | null>(null);
  const locked = useRef(false);
  const [pending,setPending] = useState<Round>();
  const [view,changeView] = useState<ReviewView>("questions");
  const [printing,setPrinting] = useState(false);
  const [source,setSource] = useState<{owner:string; items:Item[]}>();
  const [review,setReview] = useState(false);
  const [filters,setFilters] = useState(initialFilters);
  const [queue,setQueue] = useState<Active[]>([]);

  useEffect(() => {
    const navigate = () => {
      const hash = window.location.hash;
      if (hash !== "#review-print") setSource(undefined);
      setPrinting(hash === "#print" || hash === "#review-print");
      setReview(hash === "#review" || hash === "#review-print");
      setActive(undefined);
      setQueue([]);
      window.scrollTo({top:0,behavior:"instant"});
    };
    window.addEventListener("hashchange",navigate);
    navigate();
    return () => window.removeEventListener("hashchange",navigate);
  }, []);

  function leaveReview() {
    window.history.replaceState(window.history.state,"",window.location.pathname + window.location.search);
    setPrinting(false);
    setReview(false);
    changeView("questions");
    setFilters(initialFilters);
    setError(undefined);
    window.scrollTo({top:0,behavior:"instant"});
  }

  useEffect(() => {
    let mounted = true;
    const reload = () => {
      if (locked.current) return;
      void readEnglish().then(v => {
        if (!mounted || locked.current) return;
        setData(old => old && old.owner === v.owner && old.serial === v.serial &&
          old.rounds.length === v.rounds.length ? old : v);
      }, () => { if (mounted) setError("readError"); });
    };
    const storage = (e: StorageEvent) => { if (e.key === learningChangeEventKey) reload(); };
    if (!active) {
      reload();
      window.addEventListener(learningChangeEventKey,reload);
      window.addEventListener("storage",storage);
    }
    return () => {
      mounted = false;
      window.removeEventListener(learningChangeEventKey,reload);
      window.removeEventListener("storage",storage);
    };
  },[active]);

  async function open(round: Round, questions?: Question[], resume = false) {
    if (!data || locked.current) return;
    locked.current = true;
    setPending(round);
    setError(undefined);
    setBusy(true);
    setProgress(null);
    let loaded = questions;
    try {
      loaded ??= await loadRound(round,setProgress);
      const state = resume ? data : await saveEnglish(data,round);
      const view = { round, questions: loaded };
      const commit = () => { setData(state); setActive(view); };
      if (active?.round.id !== round.id) await transitionNotes(commit);
      else commit();
      return true;
    } catch (e) {
      setError(e instanceof Error && ["ENGLISH_STALE","LOCAL_OWNER_CHANGED"].includes(e.message) ? "stale" : loaded ? "saveError" : "downloadError");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function maintain(change: RecordChange) {
    if (!data || locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError(undefined);
    setPending(undefined);
    setProgress(null);
    try {
      setData(await updateEnglishRecord(data,change));
      return true;
    } catch (e) {
      setError(e instanceof Error && ["ENGLISH_STALE","LOCAL_OWNER_CHANGED"].includes(e.message) ? "stale" : "saveError");
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function exit() {
    if (!locked.current) void transitionNotes(() => {
      setQueue([]);
      setError(undefined);
      setActive(undefined);
      window.scrollTo({top:0,behavior:"instant"});
    });
  }

  const message = error && <div className="notes-error" role="alert">
    <span>{t(`english.${error}`)} <code>ENGLISH_{error.toUpperCase()}</code></span>
    {error==="downloadError" && <M3eButton variant="text" onClick={() => {
      const round = pending;
      if (round) void open(round,undefined,data?.rounds.includes(round));
    }}>{t("notes.retry")}</M3eButton>}
    {(error==="readError" || error==="stale") &&
      <M3eButton variant="text" onClick={() => window.location.reload()}>{t("common.refresh")}</M3eButton>}
  </div>;
  if (!data) return message || <PageLoading label={t("notes.loading")} />;

  if (active) {
    const { round,questions } = active;
    const current = questions[round.cursor];
    const save = (next: Round) => void open(next,questions);
    const parent = originalRound(round, data.rounds);
    const back = parent ? () => void open(parent, undefined, true) : exit;
    const next = () => save(advance(round));
    const graded = Boolean(round.responses[round.cursor]);
    const link = (mode: "pattern" | "structure" | "translate") => (
      <M3eButton variant="text" size="small" disabled={busy}
        onClick={() => void open(relatedRound(round,current,mode))}>
        {t(`english.${mode}`)}
      </M3eButton>
    );
    return <div className="notes-focus english-page stack">
      <h1 className="sr-only">{t("nav.english")}</h1>
      <div className="notes-progress stack">
        <div className="notes-progress-line">
          <div>
            <p className="notes-label">{t(`english.${round.mode}`)}</p>
            <p className="notes-progress-position" aria-live="polite">{current
              ? t("notes.position",{ current:round.cursor+1, total:questions.length }) : t("notes.complete")}</p>
          </div>
          {current && <M3eButton variant="text" disabled={busy} onClick={back}>{t(parent ? "english.back" : review ? "english.reviewBack" : "english.return")}</M3eButton>}
        </div>
        <NotesProgressIndicator key={round.id} label={t("notes.sessionProgress")} max={questions.length}
          value={round.responses.length} finished={!current} />
      </div>
      {busy && progress && <Download progress={progress} />}
      {message}
      <M3eCard variant="filled">
        <div slot="content" className="notes-card-content english-practice">
          {current ? round.mode === "translate" ?
            <EnglishTranslation key={round.id+current.id} question={current} round={round} busy={busy}
              save={save} next={next} /> : <EnglishQuestion key={round.id+current.id} question={current} round={round} busy={busy}
            submit={r => save(respond(round,r))} next={next} />
            : <EnglishResults round={round} questions={questions} busy={busy} exit={back} linked={!!parent} review={review}
              nextGroup={!parent && queue.length ? () => {
                const [group,...rest] = queue;
                void open(group.round,group.questions).then(success => { if (success) setQueue(rest); });
              } : undefined} nextMode={queue[0]?.round.mode} retry={wrong => {
              const retry = { ...round, id:crypto.randomUUID(), startedAt:Date.now(), refs:wrong.map(i => round.refs[i]), cursor:0, responses:[] };
              void open(retry,wrong.map(i => questions[i]));
            }} />}
          {graded && current && !round.parent && (current.related?.length || current.frame) ? (
            <div className="notes-actions english-related">
              <span className="notes-label">{t("english.related")}</span>
              {round.mode !== "pattern" && link("pattern")}
              {round.mode !== "structure" && link("structure")}
              {round.mode !== "translate" && Boolean(current.related?.length) && link("translate")}
            </div>
          ) : null}
        </div>
      </M3eCard>
    </div>;
  }

  if (printing && (!review || source?.owner === data.owner)) {
    return <EnglishPrint key={data.owner} owner={data.owner} settings={review ? defaults : settings}
      review={review ? source?.items : undefined} back={() => {
        if (review) {
          window.history.replaceState(window.history.state,"","#review");
          setPrinting(false);
          window.scrollTo({top:0,behavior:"instant"});
        } else {
          leaveReview();
        }
      }} />;
  }

  if (review) return <EnglishReview onPrint={items => {
    setSource({owner:data.owner,items});
    window.location.hash = "review-print";
  }} key={data.owner} rounds={data.rounds} filters={filters} setFilters={setFilters}
    view={view} changeView={changeView} resume={r => void open(r,undefined,true)} maintain={maintain}
    busy={busy} back={leaveReview} message={busy && progress ? <Download progress={progress} /> : message} start={([first,...rest]) => {
      if (first) {
        setQueue(rest);
        void open(first.round,first.questions);
      }
    }} />;

  const paused = data.rounds.filter(r => r.responses.length < r.refs.length && resumable(r)).reverse();
  const resuming = paused.some(r => pending === r);
  const status = busy ? <Download progress={progress} /> : message;
  function resume(r: Round) {
    return <div key={r.id} className="notes-resume">
      {pending === r && status ? status : <span>{t(`english.${r.mode}`)} · {t("notes.position",{current:r.cursor+1,total:r.refs.length})}</span>}
      <M3eButton variant={r === paused[0] && !settings.selected.length ? "filled" : "tonal"} onClick={() => void open(r,undefined,true)} disabled={busy}>{t("notes.resume")}</M3eButton>
    </div>;
  }
  return <div className="notes-page english-page notes-panel-enter">
    <PageHeader current="nav.english" title="nav.english" description="english.none" action={
      <div className="notes-actions">
      <M3eButton variant="outlined" disabled={busy} onClick={() => { window.location.hash = "print"; }}>{t("sheet.title")}</M3eButton>
      <M3eButton variant="outlined" disabled={busy} onClick={() => {
        setError(undefined);
        changeView("questions");
        setFilters(initialFilters);
        window.location.hash = "review";
      }}>{t("english.history")}</M3eButton>
      </div>
    } />
    <div className="notes-focus stack">
      {paused.length>0 && resume(paused[0])}
      {paused.length>1 && <M3eExpansionPanel className="notes-disclosure">
        <span slot="header">{t("english.continue")} ({paused.length-1})</span>
        <div className="stack">{paused.slice(1).map(resume)}</div>
      </M3eExpansionPanel>}
      <EnglishSetup data={data} settings={settings} change={setSettings} busy={busy}
        status={resuming ? undefined : status} start={r => void open(r)} />
      {settings.selected.length > 0 && <p className="notes-label">{t("english.local")}</p>}
    </div>
  </div>;
}
