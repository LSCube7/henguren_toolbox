"use client";

import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eFilterChip } from "@m3e/react/chips";
import { M3eOption } from "@m3e/react/option";
import { M3eSwitch } from "@m3e/react/switch";
import { TextField } from "@/app/components/TextField";
import { SelectField } from "@/app/components/SelectField";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { useState, type ReactNode } from "react";
import { chapterItems, chapters, createRound, filterItems, modes, scopes, supports, topics,
  type LocalEnglish, type Mode, type Round, type Scope } from "@/lib/english-quiz";
import { NotesModeGroup } from "../notes/NotesModeGroup";

export type Settings = {
  selected: string[]; topic: string; mode: Mode; scope: Scope; count: string; hints: boolean; writing: "type" | "paper"; keywords: boolean; order: "ordered" | "shuffle";
};

export const defaults: Settings = {
  selected: [], topic: topics[0], mode: "recall", scope: "all", count: "10", hints: false, keywords: false, writing: "type", order: "shuffle"
};

export function Picker<T extends string>({ label, value, options, change, display }: {
  label: string; value: T; options: readonly T[]; display?: (item: T) => string; change: (v: T) => void;
}) {
  return <SelectField label={label} variant="outlined" hideSubscript value={value} onInput={event => {
    const control = event.currentTarget;
    if (!control || !("value" in control)) return;
    const picked = options.find(option => option === control.value);
    if (picked) change(picked);
  }}>
    {options.map(option => <M3eOption key={option} value={option}>{display?.(option) ?? option}</M3eOption>)}
  </SelectField>;
}

export function ChapterSelection({settings,change,busy}: {
  settings: Settings; change: (value: Settings) => void; busy: boolean;
}) {
  const { t } = useI18n();
  const { selected, topic } = settings;
  const [query,setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const visible = chapters.filter(c => search
    ? [c.title,c.source,c.topic].some(s => s.toLowerCase().includes(search)) : c.topic === topic);
  const all = visible.every(c => selected.includes(c.id));
  const update = (patch: Partial<Settings>) => change({ ...settings,...patch });
  const label = (c: typeof chapters[number]) =>
    (c.topic === "句型与翻译" || c.title.startsWith(c.source) || c.source === c.topic || c.source === "生活表达") ? c.title : c.source + " · " + c.title;
  const chapterGroups = topics.map(name => ({
    name, count: chapters.filter(c => c.topic === name && selected.includes(c.id)).length
  })).filter(g => g.count > 0);
  const showGroups = chapterGroups.length > 1 || chapterGroups.some(g => g.name !== topic);
  return (<section aria-labelledby="english-chapters">
      <M3eCard variant="filled">
        <div slot="content" className="notes-card-content stack" inert={busy}>
          <div className="notes-progress-line">
            <h2 className="notes-card-title" id="english-chapters">{t("english.chapters")}</h2>
            <M3eButton variant="text" size="small" disabled={!visible.length}
              onClick={() => update({ selected: all ? selected.filter(id => !visible.some(c => c.id === id))
                : [...new Set([...selected,...visible.map(c => c.id)])] })}>
              {t(all && visible.length ? "notes.clearSelection" : "english.select")}
            </M3eButton>
          </div>
          <div className="english-fields english-chapter-tools">
            <Picker label={t("english.section")} value={topic} options={topics}
              change={value => { setQuery(""); update({ topic: value }); }} />
            <TextField type="search" label={t("english.find")} hideSubscript value={query}
              onChange={e => setQuery(e.target.value)} />
          </div>
          <div className="notes-actions notes-content-enter" role="group" aria-label={t("english.chapters")} key={topic}>
            {visible.map(c => {
              const checked = selected.includes(c.id);
              return <M3eFilterChip key={c.id} selected={checked} role="checkbox"
                aria-checked={checked ? "true" : "false"} onClick={() =>
                  update({ selected: checked ? selected.filter(id => id !== c.id) : [...selected,c.id] })}>
                <span lang="zh-CN">{label(c)}</span>
              </M3eFilterChip>;
            })}
            {!visible.length && <p role="status">{t("english.empty")}</p>}
          </div>
          {selected.length > 0 && <div className="notes-progress-line notes-content-enter">
            <span role="status" className="notes-label">{t("english.picked",{n:selected.length})}
              {showGroups && " · " + chapterGroups.map(g => g.name+" "+g.count).join(" · ")}
            </span>
            <M3eButton variant="text" size="small" onClick={() => update({selected:[]})}>{t("english.clear")}</M3eButton>
          </div>}
        </div>
      </M3eCard>
    </section>);
}

export function EnglishSetup({ data, settings, change, start, busy, status }: {
  data: LocalEnglish; settings: Settings; change: (value: Settings) => void;
  start: (round: Round) => void; busy: boolean; status?: ReactNode;
}) {
  const { t } = useI18n();
  const { selected, scope, count, order, hints, writing, keywords } = settings;
  const ids = chapterItems(selected);
  const available = modes.filter(m => !selected.length || ids.some(id => supports(id,m)));
  const mode = available.includes(settings.mode) ? settings.mode : available[0];
  const translating = mode === "translate";
  const hintKey = translating ? "english.keyHints" : "english.hints";
  const picked = filterItems(ids,mode,scope,data.rounds);
  const size = count === "all" ? picked.length : Math.min(Number(count),picked.length);
  const update = (patch: Partial<Settings>) => change({ ...settings,...patch });
  const numbers = ["5","10","20","50","all"];
  return <>
    <ChapterSelection settings={settings} change={change} busy={busy} />
    {!selected.length ? status : <section aria-labelledby="english-options" className="notes-panel-enter">
      <M3eCard variant="filled">
        <div slot="content" className="notes-card-content stack">
          <h2 className="notes-card-title" id="english-options">{t("notes.practiceSettings")}</h2>
          <div className="english-fields english-settings" inert={busy}>
            <Picker label={t("notes.practiceMode")} value={t(`english.${mode}`)}
              options={available.map(m => t(`english.${m}`))} change={v =>
                update({ mode: available.find(m => t(`english.${m}`) === v) ?? mode })} />
            <Picker label={t("english.range")} value={t(`english.${scope}`)}
              options={scopes.map(s => t(`english.${s}`))} change={v =>
                update({ scope: scopes.find(s => t(`english.${s}`) === v) ?? scope })} />
            <Picker label={t("notes.count")} value={count === "all" ? t("notes.allQuestions") : count}
              options={numbers.map(n => n === "all" ? t("notes.allQuestions") : n)}
              change={v => update({count:v === t("notes.allQuestions") ? "all" : v})} />
          </div>
          <div className="english-preferences" inert={busy}>
            <div className="notes-actions">
              <span className="notes-label">{t("english.order")}</span>
              <NotesModeGroup<Settings["order"]> label="english.order" value={order}
                options={[["ordered","english.ordered"],["shuffle","english.shuffle"]]}
                onChange={v => update({ order:v })} />
            </div>
            {translating && <div className="notes-actions notes-content-enter">
              <span className="notes-label">{t("english.writing")}</span>
              <NotesModeGroup<Settings["writing"]> label="english.writing" value={writing}
                options={[["type","english.type"],["paper","english.paper"]]}
                onChange={v => update({ writing:v })} />
            </div>}
            {!["choice","recall","pattern"].includes(mode) && <label className="notes-actions notes-content-enter notes-label">
              {t(hintKey)}
              <M3eSwitch aria-label={t(hintKey)} checked={translating ? keywords : hints}
                onInput={e => { if (e.currentTarget && "checked" in e.currentTarget) update(translating ? { keywords: Boolean(e.currentTarget.checked) } : { hints: Boolean(e.currentTarget.checked) }); }} />
            </label>}
          </div>
          <div className="notes-progress-line">
            {status ?? <span className="helper-text notes-setup-stats" role="status">{size
              ? t("english.count",{n:size,total:picked.length}) : t("english.noItems")}</span>}
            <M3eButton disabled={busy || !size} variant="filled"
              onClick={() => start({ ...createRound(picked,mode,size,order === "shuffle",translating ? keywords : hints), paper: writing === "paper" })}>
              {t("notes.start")}
            </M3eButton>
          </div>
        </div>
      </M3eCard>
    </section>}
  </>;
}
