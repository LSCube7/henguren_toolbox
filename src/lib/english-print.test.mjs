import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chapterItems, chapters, createRound, modes, packVersions, supports } from "./english-quiz.ts";
import { assemble, chapterSources, paperRows, paperExplanation, readPaper, solution, validCount } from "./english-print.ts";
import { loadQuestions } from "./client-english-packs.ts";

const ids = chapterItems(chapters.map(c => c.id));
const pool = (mode, candidates, count="1", source="chapter", shuffle=false) =>
  ({ section:{mode,count,source,shuffle}, ids:candidates });
const [a,b,c] = ids.filter(id => supports(id,"recall") && supports(id,"choice"));

test("same-mode questions retain each chapter's own count, candidates and order", () => {
  const sources = chapterSources(["daily-exam","daily-practice","patterns-exercise","sentences-life"]);
  assert.equal(sources.length,4);
  const pools = sources.map(({chapter,options},i) => {
    const {mode,ids} = options.find(o => o.mode === (i < 2 ? "recall" : "translate"));
    return pool(mode,ids,String(i+1),chapter.id,i === 3);
  });
  const paper = assemble(pools,[]);
  let cursor = 0;
  for (const {section,ids} of pools) {
    const end = cursor + Number(section.count);
    const selected = paper.items.slice(cursor,end).map(i => i.ref.id);
    assert.equal(selected.length,Number(section.count));
    assert.ok(selected.every(id => ids.includes(id)));
    if (!section.shuffle) assert.deepEqual(selected,ids.slice(0,selected.length));
    cursor = end;
  }
  assert.equal(new Set(paper.items.map(i => i.ref.id)).size,10);
  assert.deepEqual(chapterSources(["daily-practice"])[0],sources[1]);
  assert.deepEqual(chapterSources([]),[]);
});

test("layouts preserve numbering, odd rows, full-width translations and mode boundaries", () => {
  const items = ["spell","spell","spell","form","form","translate","translate"].map(mode => ({mode}));
  for (const layout of ["auto","single","double"]) {
    const rows = paperRows(items,layout,false);
    assert.deepEqual(rows.flatMap(r => Object.values(r)),items.map((_,i) => i));
    assert.ok(rows.every(r => r.second === undefined || items[r.first].mode === items[r.second].mode));
    assert.equal(rows.length,layout === "auto" ? 6 : layout === "single" ? 7 : 4);
  }
  assert.equal(paperRows(items,"auto",true).length,5);
});

test("reassign overlapping pools without changing section order or repeating items", () => {
  const paper = assemble([pool("recall",[a,b,c],"2"),pool("choice",[a])],[]);
  assert.deepEqual(paper.items.map(i => i.ref.id),[b,c,a]);
  assert.throws(() => assemble([pool("recall",[a]),pool("choice",[a])],[]),/OVERLAP/);
  for (const n of ["0","-1","","1.2","2","1e0"]) assert.equal(validCount(pool("choice",[a],n)),false);
  assert.throws(() => assemble([],[]),/COUNT/);
});

test("prefer filtered entries and retain the latest version and option order without attempts", () => {
  const [ref] = createRound([a],"choice",1,true,false).refs;
  const review = [{ref,mode:"choice",attempts:[{input:["private"]}]},
    {ref:{...ref,version:99},mode:"choice"}];
  const paper = assemble([pool("recall",[a,b]),pool("choice",[a],"1","review")],review);
  assert.deepEqual(paper.items[1],{ref,mode:"choice"});
  assert.equal(paper.items[0].ref.id,b);
  assert.ok(!JSON.stringify(paper).includes("private"));
});

test("saved choice papers freeze permutations and reject broken references", () => {
  const paper = assemble([pool("choice",[a,b,c],"3","chapter",true)],[]);
  assert.deepEqual(readPaper(JSON.stringify(paper)),paper);
  const item = paper.items[0];
  item.ref.order = [1,2,0,3];
  assert.equal(solution(item,{options:["correct","b","c","d"]}),"C. correct");
  for (const order of [[0,1,1,3],[0,1,2],null]) {
    item.ref.order = order;
    assert.equal(readPaper(JSON.stringify(paper)),undefined);
  }
  assert.equal(readPaper("{"),undefined);
  assert.equal(readPaper('{"code":"12345678","items":[]}'),undefined);
});

test("remove workbook indices from explanations without changing the pack", () => {
  const question = {explanation:"【详解】13．第一空用形容词。"};
  assert.equal(paperExplanation(question),"第一空用形容词。");
  assert.equal(question.explanation,"【详解】13．第一空用形容词。");
  assert.equal(paperExplanation({explanation:"2026 年"}),"2026 年");
});

test("all eight modes share verified pack downloads and keep corresponding answers", async t => {
  const fetch = t.mock.method(globalThis,"fetch",async url => {
    const meta = packVersions.find(p => url.endsWith("/"+p.id+"?v="+p.version));
    const file = new URL(`../assets/js/english/${meta.id}.v${meta.version}.json`,import.meta.url);
    return new Response(await readFile(file));
  });
  const pools = modes.map(mode => pool(mode,ids.filter(id => supports(id,mode)),"3"));
  const paper = readPaper(JSON.stringify(assemble(pools,[])));
  const progress = [];
  const questions = await loadQuestions(paper.items,p => progress.push(p));
  assert.equal(questions.length,24);
  assert.equal(new Set(questions.map(q => q.id)).size,24);
  assert.equal(fetch.mock.callCount(),new Set(questions.map(q => q.id.split("-")[0])).size);
  assert.equal(progress.at(-1).received,progress.at(-1).total);
  for (const [i,q] of questions.entries()) {
    const item = paper.items[i];
    assert.equal(q.id,item.ref.id);
    const text = solution(item,q);
    if (item.mode === "choice") assert.equal(item.ref.order[text.charCodeAt(0)-65],0);
    else if (["structure","multi","form","spell"].includes(item.mode)) {
      for (const slot of q.slots) assert.ok(text.includes(slot[0]));
    } else assert.equal(text,q.answer);
  }
  paper.items[0].ref.version = 9999;
  await assert.rejects(loadQuestions(paper.items,() => {}),/VERSION/);
});
