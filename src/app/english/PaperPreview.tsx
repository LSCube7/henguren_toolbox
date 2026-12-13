import { useState, type ReactNode } from "react";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eSwitch } from "@m3e/react/switch";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { paperExplanation, solution, type Paper, type Item } from "@/lib/english-print";
import type { Question } from "@/lib/english-quiz";
import { NotesModeGroup } from "../notes/NotesModeGroup";
import { Picker } from "./EnglishSetup";

function blanks(text: string) {
  return text.split("____").map((part,i) => <span key={i}>
    {i > 0 && <span className="paper-blank">({i})</span>}{part}
  </span>);
}

function Prompt({item:{mode,ref},q,lines}: {item:Item; q:Question; lines:number}) {
  const fill = ["structure","multi","form"].includes(mode);
  return <>
    <div lang="zh-CN">{mode === "choice" && "（　　）"}{blanks(q.prompt)}</div>
    {mode === "structure" && q.frame && <div lang="en">{blanks(q.frame)}</div>}
    {mode === "choice" ? <div className="paper-options" lang="en">
      {ref.order?.map((opt,i) => <span key={opt}>{String.fromCharCode(65+i)}. {q.options?.[opt]}</span>)}
    </div> : !fill && Array.from({length:mode === "translate" ? lines : 1},(_,i) =>
      <div className="paper-rule" key={i} aria-hidden="true" />)}
  </>;
}

function Answer({item,q}: {item:Item; q:Question}) {
  const answer = solution(item,q);
  const notes = new Set([q.alternative,q.sample,q.note,q.usage,paperExplanation(q)]);
  notes.delete(answer);
  return <>
    <strong>{answer}</strong>
    {[...notes].map(text => text && <p key={text}>{text}</p>)}
  </>;
}

type Pages = "tasks" | "keys" | "both";
export function PaperPreview({paper,questions,saved,save,status}: {
  paper:Paper; questions:Question[]; saved:boolean; save:()=>void; status:ReactNode;
}) {
  const { t } = useI18n();
  const [pages,setPages] = useState<Pages>("tasks");
  const [lines,setLines] = useState("3");
  const [spacing,setSpacing] = useState("standard");
  const [ruled,setRuled] = useState(true);
  const hasTranslation = paper.items.some(i => i.mode === "translate");
  const canRule = paper.items.some(i => ["translate","spell","pattern","recall"].includes(i.mode));
  const code = t("sheet.code",{code:paper.code});
  const total = t("print.total",{count:questions.length});
  function sheet(answers: boolean) {
    return <article className={"print-sheet paper-sheet " + (answers ? "paper-keys" : "paper-tasks")}
      data-space={spacing} data-ruled={ruled}>
      <header className="print-sheet__header">
        <div>
          <p className="print-sheet__eyebrow">{t("nav.english")} · {code}</p>
          <h2>{t(answers ? "sheet.keys" : "sheet.tasks")}</h2>
        </div>
        <div className="print-sheet__meta">
          <span>{total}</span>
          {!answers && <span>{t("sheet.name")} ____________　{t("sheet.date")} __________</span>}
        </div>
      </header>
      {paper.items.map((item,i) => <div className="paper-item" key={i}>
        {paper.items[i-1]?.mode !== item.mode && <h3>
          {t(`english.${item.mode}`)}
          {!answers && <small>{t(`sheet.task.${item.mode}`)}</small>}
        </h3>}
        <div className="paper-row">
          <b className="paper-number">{i+1}.</b>
          <div>{answers ? <Answer item={item} q={questions[i]} /> :
            <Prompt item={item} q={questions[i]} lines={Number(lines)} />}</div>
        </div>
      </div>)}
    </article>;
  }
  return <>
    <div className="notes-focus print-config notes-panel-enter">
      <M3eCard variant="filled">
        <div slot="content" className="notes-card-content stack">
          <div className="notes-progress-line">
            <h2 className="notes-card-title">{t("print.settingsTitle")}</h2>
            <NotesModeGroup<Pages> label="print.displayAria" value={pages} onChange={setPages}
              options={[["tasks","sheet.tasks"],["keys","sheet.keys"],["both","sheet.both"]]} />
          </div>
          <div className="english-fields">
            <Picker label={t("sheet.space")} value={spacing} options={["compact","standard","wide"]}
              display={v => t(v === "compact" ? "sheet.compact" : v === "wide" ? "sheet.wide" : "sheet.standard")}
              change={setSpacing} />
            {pages !== "keys" && hasTranslation && <Picker label={t("sheet.lines")} value={lines}
              options={["1","2","3","4","5","6"]} change={setLines} />}
            {pages !== "keys" && canRule && <label className="notes-actions notes-label">
              {t("sheet.ruled")}
              <M3eSwitch checked={ruled} aria-label={t("sheet.ruled")}
                onInput={e => { if (e.currentTarget && "checked" in e.currentTarget) setRuled(Boolean(e.currentTarget.checked)); }} />
            </label>}
          </div>
          <div className="notes-progress-line">
            <span className="notes-label" role="status">{code} · {total}</span>
            <div className="notes-actions">
              <M3eButton variant="outlined" disabled={saved} onClick={save}>{t(saved ? "sheet.saved" : "sheet.save")}</M3eButton>
              <M3eButton variant="filled" onClick={() => window.print()}>{t("print.action")}</M3eButton>
            </div>
          </div>
          {status}
        </div>
      </M3eCard>
    </div>
    {pages !== "keys" && sheet(false)}
    {pages !== "tasks" && sheet(true)}
  </>;
}
