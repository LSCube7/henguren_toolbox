"use client";

import { useState } from "react";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eFilterChip } from "@m3e/react/chips";
import { M3eIconButton } from "@m3e/react/icon-button";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { MaterialIcon } from "@/app/components/MaterialIcon";
import { TextField } from "@/app/components/TextField";
import { PageHeader } from "@/app/components/PageHeader";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { loadQuestions, type Progress } from "@/lib/client-english-packs";
import { assemble, chapterSources, readPaper, validCount, type Section, type Item, type Paper } from "@/lib/english-print";
import { modes, type Question, type Mode } from "@/lib/english-quiz";
import { NotesModeGroup } from "../notes/NotesModeGroup";
import { ChapterSelection, type Settings } from "./EnglishSetup";
import { Download } from "./Download";
import { PaperPreview } from "./PaperPreview";

type Preview = {paper: Paper; questions: Question[]};

function shelf(prefix: string) {
  try {
    return Object.keys(localStorage).filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length)).filter(code => /^[0-9A-F]{8}$/.test(code))
      .map(code => {
        const paper = readPaper(localStorage.getItem(prefix+code) ?? "");
        return {code, count:paper?.items.length, modes:[...new Set(paper?.items.map(item => item.mode))]};
      });
  } catch {
    return [];
  }
}

function reviewIds(items: Item[], mode: Mode) {
  return [...new Set(items.filter(i => i.mode === mode).map(i => i.ref.id))];
}

export function EnglishPrint({ owner, settings, review = [], back }: {
  owner: string; settings: Settings; review?: Item[]; back: () => void;
}) {
  const { t } = useI18n();
  const prefix = "henguren-v3-english-paper:" + encodeURIComponent(owner) + ":";
  const [saved,setSaved] = useState(() => shelf(prefix));
  const [deleting,setDeleting] = useState<string>();
  const [selection,setSelection] = useState(settings);
  const [preview,setPreview] = useState<Preview>();
  const [opening,setOpening] = useState(false);
  const [busy,setBusy] = useState(false);
  const [progress,setProgress] = useState<Progress | null>(null);
  const [error,setError] = useState<"overlap"|"load"|"storage"|"corrupt">();
  const sources = chapterSources(selection.selected);
  const [sections,setSections] = useState<Section[]>(() => {
    if (review.length) return modes.filter(mode => review.some(i => i.mode === mode))
      .map(mode => ({mode,source:"review",count:String(reviewIds(review,mode).length),shuffle:false}));
    return sources.map(({chapter,options}) => {
      const {mode,ids} = options.find(o => o.mode === settings.mode) ?? options[0];
      return {source:chapter.id,mode,count:String(Math.min(Number(settings.count) || ids.length,ids.length)),
        shuffle:settings.order === "shuffle"};
    });
  });
  const groups = sources.map(({chapter,options}) => ({
    id:chapter.id, name:chapter.source === chapter.title ? chapter.title : chapter.source+" · "+chapter.title, options
  }));
  if (review.length) groups.unshift({id:"review",name:t("sheet.review"),
    options:modes.map(mode => ({mode,ids:reviewIds(review,mode)})).filter(o => o.ids.length)});
  const pools = sections.map(section => {
    const group = groups.find(g => g.id === section.source);
    const ids = group?.options.find(o => o.mode === section.mode)?.ids ?? [];
    return {section,ids,name:group?.name};
  });
  const unconfigured = groups.filter(g => !sections.some(s => s.source === g.id)).length;
  const ready = pools.length > 0 && pools.every(validCount);
  const total = pools.reduce((n,p) => n + Number(p.section.count),0);
  const status = busy ? <Download progress={progress} /> : error &&
    <p role="alert" className="notes-error">{t(`sheet.${error}`)} <code>PAPER_{error.toUpperCase()}</code></p>;

  function update(next: Section[]) {
    setSections(next);
    setError(undefined);
  }

  function move(index: number, step: number) {
    const next = [...sections];
    next.splice(index + step,0,...next.splice(index,1));
    update(next);
  }

  function sourceRow({id,name,options}: typeof groups[number]) {
    const configured = sections.filter(s => s.source === id);
    return <div className="paper-source" role="group" key={id} aria-label={name}>
      <div>
        <h3>{name}</h3>
        <span className="notes-label">{configured.length
          ? t("print.total",{count:configured.reduce((sum,s) => sum + Number(s.count),0)})
          : t("sheet.choose")}</span>
      </div>
      <div className="notes-actions">
        {options.map(({mode,ids}) => {
          const found = configured.find(s => s.mode === mode);
          return <M3eFilterChip key={mode} role="checkbox" aria-checked={!!found} selected={!!found}
            onClick={() => update(found ? sections.filter(s => s !== found) :
              [...sections,{mode,source:id,count:String(id === "review" ? ids.length : Math.min(ids.length,5)),shuffle:id !== "review"}])}>
            {t(`english.${mode}`)}
          </M3eFilterChip>;
        })}
      </div>
    </div>;
  }

  async function generate(code?: string) {
    setOpening(Boolean(code));
    setBusy(true);
    setProgress(null);
    setError(undefined);
    try {
      const paper = code ? readPaper(localStorage.getItem(prefix+code) ?? "") : assemble(pools,review);
      if (!paper || (code && code !== paper.code)) return setError("corrupt");
      const questions = await loadQuestions(paper.items,setProgress);
      setPreview({paper,questions});
      window.scrollTo({top:0,behavior:"instant"});
    } catch (e) {
      setError(e instanceof Error && e.message === "ENGLISH_OVERLAP" ? "overlap" : "load");
    } finally {
      setBusy(false);
    }
  }

  function store(code: string, paper?: Paper) {
    try {
      if (paper) localStorage.setItem(prefix+code,JSON.stringify(paper));
      else localStorage.removeItem(prefix+code);
      setSaved(shelf(prefix));
      setDeleting(undefined);
      setError(undefined);
    } catch {
      setError("storage");
    }
  }

  return <div className="notes-page english-page english-print">
    <PageHeader current="nav.english" title="sheet.title" description={preview ? "sheet.printHelp" : "sheet.help"}
      action={<M3eButton variant="outlined" disabled={busy} onClick={() => {
        if (!preview) return back();
        setPreview(undefined);
        setError(undefined);
      }}>{t(preview ? "sheet.edit" : review.length ? "english.reviewBack" : "english.return")}</M3eButton>} />
    {preview ? <PaperPreview {...preview} saved={saved.some(s => s.code === preview.paper.code)} status={status}
      save={() => store(preview.paper.code,preview.paper)} /> :
    <div className="notes-focus stack print-config notes-panel-enter">
      {saved.length > 0 && <M3eExpansionPanel className="notes-disclosure">
        <span slot="header">{t("sheet.library",{n:saved.length})}</span>
        <div className="stack" inert={busy}>
          {saved.map(({code,count,modes}) => <div key={code} className="notes-progress-line">
            <div>
              <p>{t("sheet.code",{code})}{count && " · " + t("print.total",{count})}</p>
              <p className="notes-label">{modes.map(m => t(`english.${m}`)).join(" · ")}</p>
            </div>
            <div className="notes-actions">
              {deleting === code ? <>
                <M3eButton variant="text" onClick={() => setDeleting(undefined)}>{t("common.cancel")}</M3eButton>
                <M3eButton variant="tonal" onClick={() => store(code)}>{t("sheet.confirm")}</M3eButton>
              </> : <>
                <M3eButton variant="text" onClick={() => setDeleting(code)}>{t("vocab.delete")}</M3eButton>
                <M3eButton variant="tonal" onClick={() => void generate(code)}>{t("sheet.reuse")}</M3eButton>
              </>}
            </div>
          </div>)}
        </div>
      </M3eExpansionPanel>}
      {opening && status}
      <ChapterSelection settings={selection} busy={busy} change={next => {
        setSelection(next);
        update(sections.filter(s => s.source === "review" || next.selected.includes(s.source)));
      }} />
      {groups.length > 0 && <M3eCard variant="filled" className="notes-panel-enter">
        <div slot="content" className="notes-card-content stack">
          <div className="paper-builder" inert={busy}>
            <h2 className="notes-card-title">{t("sheet.chapter")}</h2>
            {groups.map(sourceRow)}
            {pools.length > 0 && <h2 className="notes-card-title">{t("sheet.plan")}</h2>}
            {pools.map((pool,i) => {
              const {section:s,ids} = pool;
              const mode = t(`english.${s.mode}`);
              const name = pool.name+" · "+mode;
              const patch = (values: Partial<Section>) => update(sections.map(v => v === s ? {...v,...values} : v));
              return <div key={s.mode+s.source} className="paper-part notes-content-enter" role="group" aria-label={name}>
                <div>
                  <h3 className="notes-card-title">{i+1}. {mode}</h3>
                  <p className="notes-label">{pool.name}</p>
                </div>
                <TextField type="number" min={1} max={ids.length} label={t("sheet.count",{n:ids.length})}
                  value={s.count} hideSubscript error={!validCount(pool)} onChange={e => patch({count:e.target.value})} />
                <NotesModeGroup label="english.order" value={s.shuffle ? "shuffle" : "ordered"}
                  options={[["ordered","sheet.sequence"],["shuffle","english.shuffle"]]}
                  onChange={v => patch({shuffle:v==="shuffle"})} />
                <div className="paper-sort">
                  <M3eIconButton disabled={!i} aria-label={t("sheet.up",{name})} onClick={() => move(i,-1)}>
                    <MaterialIcon name="arrow_back" className="paper-up" />
                  </M3eIconButton>
                  <M3eIconButton disabled={i === pools.length-1} aria-label={t("sheet.down",{name})} onClick={() => move(i,1)}>
                    <MaterialIcon name="arrow_back" className="paper-down" />
                  </M3eIconButton>
                </div>
              </div>;
            })}
          </div>
          <div className="notes-progress-line">
            <span className="notes-label" role="status">{ready ? t("print.total",{count:total}) + (unconfigured ? " · " + t("sheet.pending",{n:unconfigured}) : "")
              : t(pools.length ? "sheet.invalid" : "sheet.choose")}</span>
            <M3eButton variant="filled" disabled={busy || !ready} onClick={() => void generate()}>{t("sheet.generate")}</M3eButton>
          </div>
        </div>
      </M3eCard>}
      {!opening && status}
    </div>}
  </div>;
}
