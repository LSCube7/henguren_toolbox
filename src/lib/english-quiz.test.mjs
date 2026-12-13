import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  advance, chapterItems, chapters, createRound, emptyEnglish, filterItems, markSlots, modes,
  packVersions, replaceRound, respond, supports, relatedRound, originalRound, revealTranslation, selfAssessed
} from "./english-quiz.ts";
import { loadRound } from "./client-english-packs.ts";

const ids = chapterItems(chapters.map(c => c.id));
const data = meta => readFile(new URL(
  `../assets/js/english/${meta.id}.v${meta.version}.json`, import.meta.url
));

test("chapter selection deduplicates repeated exercises and never downloads content", t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("premature download"));
  assert.ok(ids.length < chapters.flatMap(c => c.ids).length);
  assert.deepEqual(chapterItems([]), []);
  assert.throws(() => createRound([], "choice", 5, true, false), /NO_ITEMS/);
  for (const mode of modes) {
    const eligible = filterItems(ids, mode, "all", []);
    assert.ok(eligible.length);
    const round = createRound([...eligible, ...eligible], mode, eligible.length * 2, true, true);
    assert.equal(round.refs.length, eligible.length);
    assert.deepEqual(new Set(round.refs.map(r => r.id)), new Set(eligible));
    if (mode === "choice") for (const ref of round.refs) {
      assert.deepEqual(ref.order.toSorted(), [0, 1, 2, 3]);
    }
  }
});

test("attempts are isolated by mode, revision and last submission, including resumed feedback", () => {
  const selected = ids.filter(id => supports(id, "choice")).slice(0, 2);
  const first = createRound(selected, "choice", 1, false, false);
  assert.throws(() => advance(first), /ANSWER_REQUIRED/);
  const wrong = respond(first, { grade: "no", time: 1, choice: 3 });
  assert.throws(() => respond(wrong, wrong.responses[0]), /ALREADY_ANSWERED/);
  const state = replaceRound(emptyEnglish, 0, wrong);
  assert.throws(() => replaceRound(state, 0, first), /STALE/);
  assert.equal(state.rounds[0].cursor, 0);
  const finished = replaceRound(state, 1, advance(wrong));
  assert.equal(finished.rounds.length, 1);
  assert.equal(finished.rounds[0].cursor, 1);
  assert.deepEqual(filterItems(selected, "choice", "review", finished.rounds), [selected[0]]);
  assert.deepEqual(filterItems(selected, "choice", "new", finished.rounds), [selected[1]]);
  assert.deepEqual(filterItems(selected, "recall", "done", finished.rounds), []);
  const right = respond(createRound(selected, "choice", 1, false, false), { grade: "yes", time: 2 });
  assert.deepEqual(filterItems(selected, "choice", "review", [right, wrong]), []);
  const old = { ...right, refs: [{ ...right.refs[0], revision: 0 }] };
  assert.deepEqual(filterItems(selected, "choice", "done", [old]), []);
});

test("each blank accepts only its listed spellings and normalizes typographic variations", () => {
  const q = { slots: [["neighbour", "neighbor"], ["New Year’s Day"], ["well-known"]] };
  assert.deepEqual(markSlots(q, ["NEIGHBOR", "New Year's  Day", "well‑known"]).correct, [true,true,true]);
  assert.deepEqual(markSlots(q, [" neighbour ", "wrong", "well-known"]).correct, [true,false,true]);
  assert.throws(() => markSlots(q, ["neighbour"]), /INVALID_INPUT/);
  assert.throws(() => markSlots(q, [" ", "a", "b"]), /INVALID_INPUT/);
});

test("confirmed blanks are incorrect without discarding filled slots or bypassing the slot count", () => {
  const q = { slots: [["a"], ["b"]] };
  const confirmed = { confirmedBlank: true };
  const partial = markSlots(q, ["A", "  "], confirmed);
  assert.deepEqual(partial.correct, [true, false]);
  assert.deepEqual(partial.input, ["A", "  "]);
  assert.equal(partial.grade, "no");
  assert.deepEqual(markSlots(q, ["", ""], confirmed).correct, [false, false]);
  assert.throws(() => markSlots(q, ["a"], confirmed), /INVALID_INPUT/);
  assert.throws(() => markSlots(q, ["a", ""]), /INVALID_INPUT/);
});

test("stream progress measures actual decoded bytes once per needed pack at the pinned version", async t => {
  const meta = packVersions.find(p => p.id === "daily");
  const bytes = await data(meta);
  const items = JSON.parse(bytes).items.filter(q => q.modes.includes("recall")).slice(0, 2);
  const refs = items.map(({ id, revision }) => ({ id, revision, version: meta.version }));
  const fetch = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "/api/data/english/daily?v=" + meta.version);
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(bytes.subarray(0, 37));
      controller.enqueue(bytes.subarray(37));
      controller.close();
    } }));
  });
  const progress = [];
  const received = await loadRound({ mode: "recall", refs }, p => progress.push(p));
  assert.deepEqual(received, items);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(progress, [0, 37, bytes.length].map(n => ({ received: n, total: bytes.length })));
  await assert.rejects(loadRound({ mode: "recall", refs: [{ ...refs[0], revision: 9999 }] }, () => {}), /VERSION/);
});

test("unknown versions, missing, truncated and tampered files never fall back to latest", async t => {
  const round = createRound(ids, "recall", 1, false, false);
  const ref = round.refs[0];
  const meta = packVersions.find(m => ref.id.startsWith(m.id + "-") && ref.version === m.version);
  const bytes = await data(meta);
  let response;
  const fetch = t.mock.method(globalThis, "fetch", async () => response);
  const ignore = () => {};
  await assert.rejects(loadRound({ ...round, refs: [{ ...ref, version: 99999 }] }, ignore), /VERSION/);
  assert.equal(fetch.mock.callCount(), 0);
  response = new Response(null, { status: 503 });
  await assert.rejects(loadRound(round, ignore), /DOWNLOAD/);
  response = new Response(bytes.subarray(1));
  await assert.rejects(loadRound(round, ignore), /SIZE/);
  bytes[0] ^= 1;
  response = new Response(bytes);
  await assert.rejects(loadRound(round, ignore), /HASH/);
});

test("pattern drills and translation cover their own chapters with independent grades", () => {
  const patterns = chapterItems(["patterns-pattern"]);
  const translations = chapterItems(["patterns-exercise","sentences-life"]);
  assert.equal(filterItems(patterns, "pattern", "all", []).length, 98);
  assert.equal(filterItems(patterns, "structure", "all", []).length, 98);
  assert.equal(filterItems(translations, "translate", "all", []).length, 183);
  assert.ok(selfAssessed("pattern") && selfAssessed("translate") && !selfAssessed("structure"));
  const round = createRound(patterns, "structure", 1, false, false);
  const submitted = respond(round, { grade:"yes", time:1 });
  assert.deepEqual(filterItems(patterns, "pattern", "done", [submitted]), []);
});

test("reveal is resumable without scoring, paper practice stores no text, linked drills preserve the source", () => {
  const round = createRound(["patterns-exercise-001"], "translate", 1, false, true);
  const q = { id:round.refs[0].id, related:["patterns-pattern-001"] };
  assert.throws(() => revealTranslation(round, "  ", false), /INVALID_INPUT/);
  const blank = revealTranslation(round, "  ", false, { confirmedBlank: true });
  assert.equal(blank.revealed.text, "");
  assert.equal(blank.responses.length, 0);
  assert.throws(() => revealTranslation(blank, "", false, { confirmedBlank: true }), /INVALID_INPUT/);
  assert.throws(() => relatedRound(round, q, "pattern"), /INVALID_LINK/);
  const paper = revealTranslation({ ...round, paper:true }, "discard", false);
  assert.equal(paper.revealed.text, "");
  const shown = revealTranslation(round, "  My own translation. ", true);
  assert.deepEqual(shown.revealed, { text:"My own translation.", usedHint:true });
  assert.equal(shown.responses.length, 0);
  assert.throws(() => advance(shown), /ANSWER_REQUIRED/);
  assert.throws(() => revealTranslation(shown, "override", true), /INVALID_INPUT/);
  const rated = respond(shown, { grade:"maybe", time:12, input:[shown.revealed.text] });
  assert.equal(rated.revealed, undefined);
  const linked = relatedRound(rated, q, "structure");
  assert.equal(originalRound(linked, [rated]), rated);
  assert.equal(originalRound(linked, [advance(rated)]), undefined);
  assert.equal(originalRound(linked, [{ ...rated, cursor:1, refs:[...rated.refs,...rated.refs] }]), undefined);
  assert.equal(linked.refs[0].id, q.related[0]);
  assert.equal(linked.hints, false);
  assert.equal(rated.cursor, 0);
  assert.deepEqual(rated.responses[0].input, ["My own translation."]);
  assert.deepEqual(filterItems([q.id], "translate", "review", [rated]), [q.id]);
  assert.throws(() => relatedRound(linked, q, "pattern"), /INVALID_LINK/);
});
