"use client";

import { useState } from "react";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { Dialog } from "@/app/components/Dialog";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { chapters, resumable, unfinished, type Grade, type Round } from "@/lib/english-quiz";
import type { RecordChange } from "@/lib/english-records";
import { NotesModeGroup } from "../notes/NotesModeGroup";

export type ReviewView = "questions" | "unfinished" | "completed";
export type EditRequest = { change: RecordChange; title: string };
export type RequestEdit = (request: EditRequest) => void;

const chapterNames = new Map<string,string>();
for (const chapter of chapters) for (const id of chapter.ids) {
  if (!chapterNames.has(id)) chapterNames.set(id,chapter.title);
}

function lastTime(round: Round) {
  return round.responses.at(-1)?.time ?? round.startedAt ?? 0;
}

export function RoundList({ rounds, pending, busy, resume, edit, inspect }: {
  inspect: (id: string) => void;
  rounds: Round[]; pending: boolean; busy: boolean; resume: (round: Round) => void; edit: RequestEdit;
}) {
  const { t,locale } = useI18n();
  const [limit,setLimit] = useState(12);
  const items = rounds.filter(r => unfinished(r) === pending).sort((a,b) => lastTime(b)-lastTime(a));
  if (!items.length) return <p role="status">{t(pending ? "english.emptyPending" : "english.emptyDone")}</p>;
  return <>
    {items.slice(0,limit).map(r => {
      const date = lastTime(r);
      const titles = [...new Set(r.refs.map(ref => chapterNames.get(ref.id) ?? ref.id))];
      const title = t(`english.${r.mode}`) + " · " + titles.join("、");
      const detail = r.remotePartial ? t("english.remotePartial",{n:r.responses.length}) :
        t("english.answered",{n:r.responses.length,total:r.refs.length});
      const when = date ? new Date(date).toLocaleString(locale) : "";
      const description = [title,detail,when].filter(Boolean).join(" · ");
      return <M3eCard key={r.id} variant="filled" className="english-round">
        <div slot="content" className="notes-card-content spread">
          <div className="english-round-info">
            <h2 className="notes-question-title">{title}</h2>
            <p className="notes-label">{detail}{when && " · " + when}</p>
            {pending && !r.remotePartial && !resumable(r) && <p className="notes-label">{t("english.archive")}</p>}
          </div>
          <div className="notes-actions">
            {pending && resumable(r) && <M3eButton variant="tonal" disabled={busy}
              onClick={() => resume(r)}>{t("notes.resume")}</M3eButton>}
            {r.responses.length > 0 && <M3eButton variant="text" disabled={busy}
              onClick={() => inspect(r.id)}>{t("english.inspect")}</M3eButton>}
            {pending && !r.remotePartial && r.responses.length > 0 && <M3eButton variant="text" disabled={busy}
              onClick={() => edit({change:{kind:"finishRound",id:r.id},title:description})}>{t("english.finishRound")}</M3eButton>}
            <M3eButton variant="text" disabled={busy}
              onClick={() => edit({change:{kind:"deleteRound",id:r.id},title:description})}>{t("english.deleteRound")}</M3eButton>
          </div>
        </div>
      </M3eCard>;
    })}
    {items.length > limit && <M3eButton variant="text" onClick={() => setLimit(limit+12)}>{t("english.moreRounds")}</M3eButton>}
  </>;
}

export function RecordDialog({ request, busy, cancel, save }: {
  request: EditRequest; busy: boolean; cancel: () => void; save: (change: RecordChange) => void;
}) {
  const { t } = useI18n();
  const { change,title } = request;
  const [grade,setGrade] = useState<Grade>(change.kind === "adjust" ? change.grade : "no");
  const action = t(`english.${change.kind}`);
  return <Dialog open disableClose={busy} onCancel={cancel} onClosed={cancel} aria-label={action}>
    <div slot="header">{action}</div>
    <div className="stack english-record-dialog">
      <p>{title}</p>
      <p>{t(`english.${change.kind}Hint`)}</p>
      {change.kind === "adjust" && <NotesModeGroup<Grade> label="english.historyGrade" value={grade}
        options={[["no","english.no"],["maybe","english.maybe"],["yes","english.yes"]]} onChange={setGrade} />}
    </div>
    <div slot="actions">
      <M3eButton variant="text" disabled={busy} onClick={cancel}>{t("common.cancel")}</M3eButton>
      <M3eButton variant="text" disabled={busy || (change.kind === "adjust" && grade === change.grade)}
        onClick={() => save(change.kind === "adjust" ? { ...change,grade } : change)}>
        {t(change.kind === "adjust" ? "english.saveGrade" : change.kind === "finishRound" ? "english.confirmFinish" : "english.confirmDelete")}
      </M3eButton>
    </div>
  </Dialog>;
}
