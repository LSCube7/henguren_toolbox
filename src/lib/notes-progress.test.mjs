import assert from "node:assert/strict";
import test from "node:test";
import { mergeStoredNotes, notesCount, notesHistory, packNotesHistory, packNotesProgress, unpackNotesProgress, unpackNotesHistory } from "./notes-sync.ts";
import { adoptGuestNotes } from "./learning-ownership.ts";
import { buildNotesHistory, filterNotesHistory } from "./notes-history.ts";
import { createNotesReplay, notesAttemptId, notesModeAt, emptyNotesProgress, isNotesAttemptPending, latestNotesAttempts, mergeNotesProgressData, parseNotesProgress } from "./notes-progress.ts";

function question(revision = 1) {
  return {
    id: "q-1", revision, packVersion: revision, annotationId: "annotation-1", noteId: "note-1", bookId: "book-1", book: "必修上册",
    workId: "work-1", title: "劝学", sentence: "君子曰：学不可以已。",
    target: { text: "学", start: 4, end: 5 },
    options: [
      { id: "a", text: "学习", explanation: "正确。" },
      { id: "b", text: "停下", explanation: "错误。" },
      { id: "c", text: "同学", explanation: "错误。" },
      { id: "d", text: "学校", explanation: "错误。" }
    ],
    correctOptionId: "a", explanation: "学不可以已。", definition: "学习", sourceNoteTerm: "学", sourceNoteDefinition: "学习",
    textbookPage: 12, sourceNoteLabel: "注释 1", sourceHash: "a".repeat(64), needsReview: false,
    review: { status: "approved", reviewer: "reviewer", reviewedAt: "2026-01-01T00:00:00.000Z", basis: "教材" }
  };
}

function session(index = 0, revision = 1) {
  return {
    id: "session-1", questions: [question(revision)], index,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z"
  };
}

function attempt(selectedOptionId = "a", revision = 1) {
  return {
    id: "session-1:q-1", sessionId: "session-1", question: question(revision), selectedOptionId,
    correct: selectedOptionId === "a", createdAt: "2026-01-01T00:01:00.000Z"
  };
}

test("accepts a valid historical question revision in progress snapshots", () => {
  const progress = parseNotesProgress({ schemaVersion: 1, attempts: [attempt("a", 1)], session: session(1, 1) });
  assert.equal(progress.attempts[0].question.revision, 1);
  assert.equal(progress.session?.questions[0].revision, 1);
});

test("merges identical attempt events once and rejects conflicting duplicate events", () => {
  const local = parseNotesProgress({ schemaVersion: 1, attempts: [attempt()], session: session() });
  const same = parseNotesProgress({ schemaVersion: 1, attempts: [attempt()], session: null });
  assert.equal(mergeNotesProgressData(local, same).attempts.length, 1);
  assert.equal(mergeNotesProgressData(local, same).session.index, local.session.index, "Duplicate imports preserve the feedback cursor");

  const conflicting = parseNotesProgress({ schemaVersion: 1, attempts: [attempt("b")], session: null });
  assert.throws(() => mergeNotesProgressData(local, conflicting), /存在冲突/);
});

test("rejects malicious answers and conflicting duplicate events inside one backup", () => {
  assert.throws(() => parseNotesProgress({ schemaVersion: 1, attempts: [{ ...attempt(), selectedOptionId: "unknown" }], session: null }), /不存在的选项/);
  assert.throws(() => parseNotesProgress({ schemaVersion: 1, attempts: [{ ...attempt(), correct: false }], session: null }), /正确性无效/);
  assert.throws(() => parseNotesProgress({ schemaVersion: 1, attempts: [{ ...attempt(), createdAt: "not-a-date" }], session: null }), /ISO 日期/);
  assert.throws(() => parseNotesProgress({ schemaVersion: 1, attempts: [attempt(), attempt("b")], session: null }), /存在冲突/);
});

test("checks attempts against their current session snapshot and cursor", () => {
  assert.throws(() => parseNotesProgress({ schemaVersion: 1, attempts: [], session: session(1) }), /缺少已完成题目/);
  assert.throws(() => parseNotesProgress({ schemaVersion: 1, attempts: [attempt("a", 2)], session: session() }), /快照不一致/);
  const secondQuestion = { ...question(), id: "q-2", annotationId: "annotation-2", noteId: "note-2" };
  const futureAttempt = { ...attempt(), id: "session-1:q-2", question: secondQuestion };
  assert.throws(() => parseNotesProgress({
    schemaVersion: 1,
    attempts: [futureAttempt],
    session: { ...session(), questions: [question(), secondQuestion] }
  }), /未来位置/);
});

test("preserves imported history but never restores an unknown active session", () => {
  const local = emptyNotesProgress();
  const incoming = parseNotesProgress({ schemaVersion: 1, attempts: [attempt()], session: session() });
  const merged = mergeNotesProgressData(local, incoming);
  assert.equal(merged.session, null);
  assert.equal(merged.attempts.length, 1);
});

test("moves a matching local session forward only through imported contiguous history", () => {
  const local = parseNotesProgress({ schemaVersion: 1, attempts: [], session: session() });
  const incoming = parseNotesProgress({ schemaVersion: 1, attempts: [attempt()], session: null });
  assert.equal(mergeNotesProgressData(local, incoming).session?.index, 1);

  const conflictingSession = parseNotesProgress({ schemaVersion: 1, attempts: [], session: session(0, 2) });
  assert.throws(() => mergeNotesProgressData(local, conflictingSession), /题目快照不一致/);
});

function recallAttempt(rating = "uncertain", sessionId = "recall-1") {
  return { id: `${sessionId}:q-1`, sessionId, question: question(), mode: "recall", rating, createdAt: "2026-01-02T00:01:00.000Z" };
}

test("normalizes legacy choice records without losing history and deduplicates explicit modes", () => {
  const legacy = parseNotesProgress({ schemaVersion: 1, attempts: [attempt()], session: session() });
  assert.equal(legacy.session.mode, "choice");
  assert.equal(legacy.attempts[0].mode, "choice");
  const modern = parseNotesProgress({ schemaVersion: 1, attempts: [{ ...attempt(), mode: "choice" }], session: null });
  assert.equal(mergeNotesProgressData(legacy, modern).attempts.length, 1);
});

test("recall ratings survive backup merge without becoming correctness results", () => {
  const incoming = parseNotesProgress({ schemaVersion: 1, attempts: [recallAttempt()], session: null });
  const merged = mergeNotesProgressData(emptyNotesProgress(), incoming);
  assert.equal(merged.attempts[0].rating, "uncertain");
  assert.equal("correct" in merged.attempts[0], false);
  assert.equal(mergeNotesProgressData(merged, incoming).attempts.length, 1);
  assert.throws(() => mergeNotesProgressData(merged, { ...incoming, attempts: [recallAttempt("remembered")] }), /冲突/);
});

test("rejects invalid ratings, mode mixing, and recalled answer fields", () => {
  const parse = (event) => parseNotesProgress({ schemaVersion: 1, attempts: [event], session: null });
  assert.throws(() => parse(recallAttempt("invalid")), /回忆评价无效/);
  assert.throws(() => parse({ ...recallAttempt(), correct: true }), /不能包含选择题答案/);
  assert.throws(() => parse({ ...attempt(), rating: "remembered" }), /不能包含回忆评价/);
  assert.throws(() => parse({ ...attempt(), mode: "invalid" }), /练习模式无效/);
  assert.throws(() => parseNotesProgress({ schemaVersion: 1, attempts: [recallAttempt("remembered", "session-1")], session: session() }), /练习模式不一致/);
  const local = parseNotesProgress({ schemaVersion: 1, attempts: [], session: session() });
  const incoming = parseNotesProgress({ schemaVersion: 1, attempts: [], session: { ...session(), mode: "recall" } });
  assert.throws(() => mergeNotesProgressData(local, incoming), /练习模式不一致/);
});

test("latest attempts and pending review remain independent for each practice mode", () => {
  const oldRecall = { ...recallAttempt("remembered", "recall-old"), createdAt: "2026-01-01T00:00:00.000Z" };
  const progress = parseNotesProgress({ schemaVersion: 1, attempts: [attempt(), oldRecall, recallAttempt()], session: null });
  const choice = latestNotesAttempts(progress.attempts, "choice");
  const recall = latestNotesAttempts(progress.attempts, "recall");
  assert.equal(choice.length, 1);
  assert.equal(recall.length, 1);
  assert.equal(isNotesAttemptPending(choice[0]), false);
  assert.equal(isNotesAttemptPending(recall[0]), true);
  assert.equal(recall[0].rating, "uncertain");
  assert.equal(isNotesAttemptPending(recallAttempt("forgotten")), true);
  assert.equal(isNotesAttemptPending(recallAttempt("remembered")), false);
});

test("recall imports advance only matching contiguous sessions", () => {
  const local = parseNotesProgress({ schemaVersion: 1, attempts: [], session: { ...session(), id: "recall-1", mode: "recall" } });
  const incoming = parseNotesProgress({ schemaVersion: 1, attempts: [recallAttempt()], session: null });
  assert.equal(mergeNotesProgressData(local, incoming).session.index, 1);
});

test("new question revisions cannot clear pending review for historical revisions", () => {
  const oldRecall = recallAttempt("forgotten", "old-revision");
  const newRecall = { ...recallAttempt("remembered", "new-revision"), question: question(2), createdAt: "2026-01-03T00:01:00.000Z" };
  const oldChoice = { ...attempt("b"), mode: "choice" };
  const newChoice = { ...attempt("a", 2), id: "choice-new:q-1", sessionId: "choice-new", mode: "choice", createdAt: "2026-01-03T00:01:00.000Z" };
  const progress = parseNotesProgress({ schemaVersion: 1, attempts: [oldRecall, newRecall, oldChoice, newChoice], session: null });
  for (const mode of ["choice", "recall"]) {
    const latest = latestNotesAttempts(progress.attempts, mode);
    assert.equal(latest.length, 2);
    assert.equal(latest.filter(isNotesAttemptPending).length, 1);
    assert.equal(latest.find(isNotesAttemptPending).question.revision, 1);
  }
});

test("recall-only questions round trip through progress but are rejected by choice sessions", () => {
  const recallQuestion = question();
  delete recallQuestion.options;
  delete recallQuestion.correctOptionId;
  const recallSession = { ...session(1), mode: "recall", questions: [recallQuestion] };
  const recallAttempt = { ...attempt(), question: recallQuestion, mode: "recall", rating: "forgotten" };
  delete recallAttempt.selectedOptionId;
  delete recallAttempt.correct;
  const stored = JSON.parse(JSON.stringify({ schemaVersion: 1, attempts: [recallAttempt], session: recallSession }));
  assert.deepEqual(parseNotesProgress(stored), stored);
  assert.throws(() => parseNotesProgress({ ...stored, attempts: [], session: { ...recallSession, mode: "choice", index: 0 } }), /未编排选项/);
  assert.throws(() => parseNotesProgress({ ...stored, session: null, attempts: [{ ...attempt(), question: recallQuestion }] }), /不存在的选项/);
});

test("filtered replays respect sort, status, revisions and both modes of a single question", () => {
  const history = buildNotesHistory(parseNotesProgress({
    ...emptyNotesProgress(),
    attempts: [
      attempt("b"), recallAttempt(), recallAttempt("forgotten", "second"),
      { ...attempt("b", 2), sessionId: "v2", id: "v2:q-1", createdAt: "2026-01-03T00:00:00.000Z" },
      { ...recallAttempt("forgotten", "other"), id: "other:q-2", question: { ...question(), id: "q-2", title: "师说" } }
    ]
  }).attempts);
  const items = filterNotesHistory(history, { sort: "difficulty", search: "劝学" });
  const replay = createNotesReplay(items);
  assert.deepEqual(replay.modes, ["recall", "choice", "choice"]);
  assert.deepEqual(replay.questions.map((q) => q.revision), [1, 2, 1]);
  const attempts = items.map(({ latestAttempt }, index) => ({
    ...latestAttempt, question: replay.questions[index], id: notesAttemptId(replay, index), sessionId: replay.id
  }));
  assert.equal(new Set(attempts.map((a) => a.id)).size, 3);
  const saved = parseNotesProgress({ schemaVersion: 1, attempts, session: { ...replay, index: 2 } });
  assert.equal(notesModeAt(saved.session), "choice");
  const cloud = unpackNotesHistory(JSON.parse(JSON.stringify(packNotesHistory(saved.attempts))), (_, version) => question(version));
  assert.equal(cloud.session, null);
  assert.deepEqual(cloud.attempts, saved.attempts);
  assert.deepEqual(mergeNotesProgressData(saved, cloud), saved);
  assert.equal(mergeNotesProgressData(saved, saved).attempts.length, 3);
  assert.throws(() => parseNotesProgress({ ...saved, session: { ...replay, modes: ["recall"] } }), /模式不一致/);
  assert.throws(() => parseNotesProgress({ ...saved, session: { ...replay, index: 0 } }), /未来位置/);
  assert.throws(() => createNotesReplay([]), /没有可重练/);
  assert.throws(() => parseNotesProgress({ ...emptyNotesProgress(), session: createNotesReplay([items[0], items[0]]) }), /重复题目/);
});

test("adopting guest notes preserves unfinished rounds and never moves them on login alone", () => {
  const guest = packNotesProgress(parseNotesProgress({ schemaVersion: 1, attempts: [attempt()], session: session() }));
  const account = packNotesProgress(parseNotesProgress({ schemaVersion: 1, attempts: [recallAttempt()], session: { ...session(), id: "other" } }));
  const moved = adoptGuestNotes(undefined, guest);
  assert.deepEqual(moved.notes, guest);
  assert.equal(moved.remaining, undefined);
  const both = adoptGuestNotes(account, guest);
  assert.equal(both.notes.session.id, "other");
  assert.equal(notesCount(both.notes), 2);
  assert.deepEqual(both.remaining, guest);
});

test("compact local round preserves answers, cursor, old version and rejects missing or mismatched packs", () => {
  const saved = parseNotesProgress({ schemaVersion: 1, attempts: [attempt("b")], session: session() });
  const local = JSON.parse(JSON.stringify(packNotesProgress(saved)));
  assert.deepEqual(unpackNotesProgress(local, (_, version) => question(version)), saved);
  assert.throws(() => unpackNotesProgress(local, () => question(2)), /VERSION_UNAVAILABLE/);
  assert.throws(() => unpackNotesProgress(local, () => undefined), /VERSION_UNAVAILABLE/);
  assert.throws(() => unpackNotesProgress(local, () => ({ ...question(), revision: 2 })), /VERSION_UNAVAILABLE/);
  const backup = notesHistory(local);
  assert.equal("session" in backup, false);
  assert.equal(mergeStoredNotes(local, backup).session.index, 0);
  assert.equal(mergeStoredNotes({ ...local, rounds: [] }, backup).session.index, 1);
  assert.equal(mergeStoredNotes(undefined, backup).session, null);
  const wrongOrder = structuredClone(backup);
  wrongOrder.rounds[0].events[0][3] = "3210";
  assert.throws(() => mergeStoredNotes({ ...local, rounds: [] }, wrongOrder), /CONFLICT/);
  const wrongQuestion = structuredClone(backup);
  wrongQuestion.rounds[0].events[0][0] = "q-2";
  assert.throws(() => mergeStoredNotes({ ...local, rounds: [] }, wrongQuestion), /CONFLICT/);
});
