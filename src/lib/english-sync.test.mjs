import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRound, respond, advance, packVersions, chapterItems } from "./english-quiz.ts";
import { adoptEnglish, englishHistory, englishCount, parseEnglishHistory, mergeEnglishHistory, mergeLocalEnglish } from "./english-sync.ts";
import { reviewEntries, filteredEntries, initialFilters, replayGroups } from "./english-review.ts";
import { loadEnglishHistory } from "./client-english-packs.ts";
import { parseVocabSnapshot } from "./vocab-sync.ts";
import { saveVocabSnapshot } from "./vocab-sync-store.ts";
import { confirmLearningUpload, hasPendingLearning, trackEnglishChange } from "./learning-ownership.ts";

const local = (...rounds) => ({serial:1, rounds});
const typed = () => respond(createRound(chapterItems(["patterns-exercise"]), "translate", 2, false, false),
  { time:100, grade:"maybe", input:["private answer"], usedHint:true });
const payload = english => ({ schemaVersion:2, records:[], english });
function memoryStore() {
  let value = null, writes = 0;
  return {
    read: async () => ({value,etag:String(writes)}),
    backup: async () => {},
    write: async next => { writes++; value = next; },
    writes: () => writes
  };
}

test("sync and backup project only graded attempts, retain private text locally and restore no cursor", () => {
  const graded = typed();
  const unfinished = { ...advance(graded), revealed:{ text:"draft", usedHint:false } };
  const history = englishHistory(local(unfinished));
  const json = JSON.stringify(history);
  assert.doesNotMatch(json,/private answer|draft|input|cursor|revealed|patterns-exercise-002/);
  assert.equal(englishCount(history),1);
  assert.deepEqual(parseEnglishHistory(JSON.parse(json),true),history);
  const merged = mergeLocalEnglish(local(unfinished),history);
  assert.deepEqual(merged.rounds,[unfinished]);
  const remote = mergeLocalEnglish(undefined,history);
  assert.equal(remote.rounds[0].cursor,1);
  assert.equal(remote.rounds[0].refs.length,1);
  assert.equal(remote.rounds[0].responses[0].input,undefined);
  assert.deepEqual(englishHistory(remote),history);
  assert.equal(adoptEnglish(remote,local(unfinished)).rounds[0].revealed.text,"draft");
});

test("guest transfer preserves private answers in overlapping history and rejects competing drafts", () => {
  const first = typed();
  const complete = advance(first);
  const guest = local({ ...complete, refs:complete.refs.slice(0,1) });
  const account = mergeLocalEnglish(undefined,englishHistory(local(respond(complete,{ grade:"yes",time:300 }))));
  const adopted = adoptEnglish(account,guest);
  assert.equal(englishCount(adopted),2);
  assert.deepEqual(adopted.rounds[0].responses[0].input,["private answer"]);
  assert.throws(() => adoptEnglish(account,local(complete)), /ENGLISH_CONFLICT/);
  const conflicting = structuredClone(guest);
  conflicting.rounds[0].responses[0].input = ["another answer"];
  assert.throws(() => adoptEnglish(guest,conflicting), /ENGLISH_CONFLICT/);
});

test("prefix extension, concurrent independent devices, repeated uploads and vocab-only overwrite", async () => {
  const store = memoryStore(), a = typed(), b = typed();
  const first = englishHistory(local(a)), other = englishHistory(local(b));
  const extended = englishHistory(local(respond(advance(a),{ grade:"yes",time:300 })));
  const merge = history => saveVocabSnapshot(store,"u",payload(history),"merge");
  await merge(first);
  await merge(other);
  const union = await merge(extended);
  assert.equal(englishCount(union.english),3);
  assert.deepEqual(mergeEnglishHistory([other,extended,first]),union.english);
  const writes = store.writes();
  await merge(first);
  assert.equal(store.writes(),writes);
  const overwritten = await saveVocabSnapshot(store,"u",payload(undefined),"overwrite");
  assert.deepEqual(overwritten.english,union.english);
  const conflicting = structuredClone(extended);
  conflicting.rounds[0].events[0][4] = "no";
  await assert.rejects(merge(conflicting), {code:"ENGLISH_CONFLICT", status:409});
  assert.deepEqual((await store.read()).value.english,union.english);
});

test("invalid history, fake choices, wrong revisions and duplicate rounds are rejected", () => {
  const round = createRound(chapterItems(["daily-exam"]), "choice",1,false,false);
  const history = englishHistory(local(respond(round,{ time:101,choice:0,grade:"yes" })));
  assert.equal(englishCount(parseVocabSnapshot(payload(history),"u","cloud").english),1);
  for (const [index,value] of [[2,999],[3,-1],[4,"no"],[5,"0000"],[6,4],[7,"free text"]]) {
    const invalid = structuredClone(history);
    invalid.rounds[0].events[0][index] = value;
    assert.throws(() => parseVocabSnapshot(payload(invalid),"u","cloud"),{ code:"INVALID_ENGLISH" });
  }
  assert.throws(() => parseEnglishHistory({ version:1, rounds:[...history.rounds,...history.rounds] }),/INVALID/);
  const old = parseVocabSnapshot({records:[]},"u");
  assert.equal(old.english,undefined);
});

test("only new submissions mark an account pending and a vocabulary upload cannot confirm them", () => {
  const initial = {localVersion:1,confirmedVersion:1,enabled:true};
  const next = {owner:"account:test",sync:initial,english:local(typed())};
  trackEnglishChange(undefined,next);
  assert.equal(hasPendingLearning(next.sync),true);
  assert.equal(hasPendingLearning(confirmLearningUpload(next.sync,1,undefined)),true);
  const confirmed = confirmLearningUpload(next.sync,1,1,"e");
  next.sync = confirmed;
  trackEnglishChange(next.english,next);
  assert.equal(hasPendingLearning(next.sync),false);
  const guest = { ...next, owner:"guest" };
  trackEnglishChange(undefined,guest);
  assert.equal(guest.sync,confirmed);
});

test("review keeps available packs, separates modes, groups repeated attempts and replays only matches", async t => {
  const daily = packVersions.find(p => p.id === "daily");
  const bytes = await readFile(new URL(`../assets/js/english/daily.v${daily.version}.json`,import.meta.url));
  const fetch = t.mock.method(globalThis,"fetch",async url =>
    url.includes("/daily?") ? new Response(bytes) : new Response(null,{status:503}));
  const id = chapterItems(["daily-exam"]).find(id => JSON.parse(bytes).items.some(x => x.id === id && x.options));
  const recall = time => respond(createRound([id],"recall",1,false,false),{grade:time === 3 ? "yes" : "no",time});
  const choice = respond(createRound([id],"choice",1,false,false),{grade:"no",time:10,choice:2});
  const rounds = [recall(1),recall(3),choice,typed()];
  const {questions,failed} = await loadEnglishHistory(rounds);
  assert.equal(failed,1);
  assert.equal(fetch.mock.callCount(),2);
  const entries = reviewEntries(rounds,questions);
  assert.equal(entries.length,3);
  assert.deepEqual(replayGroups(entries).map(g => g.round.mode),["choice","recall"]);
  const query = filters => filteredEntries(entries,{...initialFilters,...filters});
  const latest = query({mode:"choice"})[0];
  assert.ok(latest.question);
  const older = { ...latest, ref:{...latest.ref,version:latest.ref.version-1} };
  const groups = replayGroups([latest,older]);
  assert.deepEqual(groups.map(g => g.round.refs),[[latest.ref],[older.ref]]);
  assert.equal(query({search:"RAINY"}).length,2);
  assert.equal(query({search:"雨天",mode:"recall"})[0].attempts.length,2);
  assert.equal(query({chapter:"daily-exam",grade:"review"})[0].mode,"choice");
  assert.equal(query({grade:"yes"}).length,1);
  assert.equal(query({concept:query({mode:"choice"})[0].concepts[0]}).length,1);
  assert.equal(replayGroups(query({search:"private answer"})).length,0);
});
