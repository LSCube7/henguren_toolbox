import { useState, type ReactNode } from "react";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eExpansionPanel } from "@m3e/react/expansion-panel";
import { M3eSwitch } from "@m3e/react/switch";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import { paperExplanation, paperRows, solution, type Layout, type Paper, type Item } from "@/lib/english-print";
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
      <div className={q.answer.length > 26 ? "paper-rule paper-long" : "paper-rule"} key={i} aria-hidden="true" />)}
  </>;
}

function Answer({item,q,details}: {item:Item; q:Question; details:boolean}) {
  const answer = solution(item,q);
  const notes = new Set([q.alternative,q.sample,q.note,q.usage,paperExplanation(q)]);
  notes.delete(answer);
  return <>
    <strong>{answer}</strong>
    {details && [...notes].map(text => text && <p key={text}>{text}</p>)}
  </>;
}

function Toggle({label,value,change}: {label:string; value:boolean; change:(checked:boolean)=>void}) {
  return <label className="notes-actions notes-label">
    {label}
    <M3eSwitch checked={value} aria-label={label} onInput={e => {
      if (e.currentTarget && "checked" in e.currentTarget) change(Boolean(e.currentTarget.checked));
    }} />
  </label>;
}

type Pages = "tasks" | "keys" | "both";
export function PaperPreview({paper,questions,saved,save,status}: {
  paper:Paper; questions:Question[]; saved:boolean; save:()=>void; status:ReactNode;
}) {
  const { t } = useI18n();
  const [pages,setPages] = useState<Pages>("tasks");
  const [lines,setLines] = useState("3");
  const [spacing,setSpacing] = useState<"compact"|"standard"|"wide">("standard");
  const [layout,setLayout] = useState<Layout>("auto");
  const [size,setSize] = useState("11");
  const [details,setDetails] = useState(true);
  const [instructions,setInstructions] = useState(true);
  const [identity,setIdentity] = useState(true);
  const [ruled,setRuled] = useState(true);
  const hasTranslation = paper.items.some(i => i.mode === "translate");
  const canRule = paper.items.some(i => ["translate","spell","pattern","recall"].includes(i.mode));
  const code = t("sheet.code",{code:paper.code});
  const total = t("print.total",{count:questions.length});
  function question(i: number, answers: boolean) {
    const item = paper.items[i];
    return <div className="paper-row" key={i} data-mode={item.mode}>
      <b className="paper-number">{i+1}.</b>
      <div>{answers ? <Answer item={item} q={questions[i]} details={details} /> :
        <Prompt item={item} q={questions[i]} lines={Number(lines)} />}</div>
    </div>;
  }

  function sheet(answers: boolean) {
    return <article className={"print-sheet paper-sheet " + (answers ? "paper-keys" : "paper-tasks")}
      data-space={spacing} data-ruled={ruled} style={{fontSize:size+"pt"}}>
      <header className="print-sheet__header">
        <div>
          <p className="print-sheet__eyebrow">{t("nav.english")} · {code}</p>
          <h2>{t(answers ? details ? "sheet.keys" : "sheet.answers" : "sheet.tasks")}</h2>
        </div>
        <div className="print-sheet__meta">
          <span>{total}</span>
          {!answers && identity && <span>{t("sheet.name")} ____________　{t("sheet.date")} __________</span>}
        </div>
      </header>
      {paperRows(paper.items,layout,answers && !details).map(({first,second}) => {
        const mode = paper.items[first].mode;
        return <div className="paper-item" key={first}>
          {paper.items[first-1]?.mode !== mode && <h3>
            {t(`english.${mode}`)}
            {!answers && instructions && <small>{t(`sheet.task.${mode}`)}</small>}
          </h3>}
          <div className={second === undefined ? undefined : "paper-pair"}>
            {question(first,answers)}
            {second !== undefined && question(second,answers)}
          </div>
        </div>;
      })}
    </article>;
  }

  return <>
    <div className="notes-focus print-config notes-panel-enter">
      <M3eCard variant="filled">
        <div slot="content" className="notes-card-content paper-tools">
          <div className="notes-progress-line">
            <NotesModeGroup<Pages> label="print.displayAria" value={pages} onChange={setPages}
              options={[["tasks","sheet.tasks"],["keys","sheet.answers"],["both","sheet.both"]]} />
            <span className="notes-label" role="status">{code} · {total}</span>
            <div className="notes-actions">
              <M3eButton variant="outlined" disabled={saved} onClick={save}>{t(saved ? "sheet.saved" : "sheet.save")}</M3eButton>
              <M3eButton variant="filled" onClick={() => window.print()}>{t("print.action")}</M3eButton>
            </div>
          </div>
          <div className="paper-layout">
            <div className="notes-actions">
              <span className="notes-label">{t("sheet.layout")}</span>
              <NotesModeGroup<Layout> label="sheet.layout" value={layout} onChange={setLayout}
                options={[["auto","sheet.auto"],["single","sheet.single"],["double","sheet.double"]]} />
            </div>
            <div className="notes-actions">
              <span className="notes-label">{t("sheet.space")}</span>
              <NotesModeGroup<typeof spacing> label="sheet.space" value={spacing} onChange={setSpacing}
                options={[["compact","sheet.compact"],["standard","sheet.standard"],["wide","sheet.wide"]]} />
            </div>
            {pages !== "tasks" && <Toggle label={t("sheet.details")} value={details} change={setDetails} />}
          </div>
          <M3eExpansionPanel className="notes-disclosure paper-more">
            <span slot="header">{t("sheet.more")}</span>
            <div className="paper-options-panel">
              <Picker label={t("sheet.size")} value={size} options={["10","11","12","14"]} change={setSize} />
              {pages !== "keys" && hasTranslation && <Picker label={t("sheet.lines")} value={lines}
                options={["1","2","3","4","5","6"]} change={setLines} />}
              {pages !== "keys" && <>
                {canRule && <Toggle label={t("sheet.ruled")} value={ruled} change={setRuled} />}
                <Toggle label={t("sheet.instructions")} value={instructions} change={setInstructions} />
                <Toggle label={t("sheet.identity")} value={identity} change={setIdentity} />
              </>}
            </div>
          </M3eExpansionPanel>
          {status}
        </div>
      </M3eCard>
    </div>
    {pages !== "keys" && sheet(false)}
    {pages !== "tasks" && sheet(true)}
  </>;
}
