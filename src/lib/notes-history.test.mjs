import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNotesHistory,
  filterNotesHistory,
  notesAttemptNeedsReview,
  notesHistoryKey,
  notesHistoryWorks
} from "./notes-history.ts";

function question(id = "q-1", revision = 1, bookId = "book-1", workId = "work-1") {
  return {
    id,
    revision,
    bookId,
    book: bookId === "book-1" ? "必修上册" : "必修下册",
    workId,
    title: workId === "work-1" ? "劝学" : "师说",
    sentence: "原句",
    target: { text: id }
  };
}

function choiceAttempt({ id, sessionId = id, q = question(), createdAt, correct }) {
  return { id, sessionId, question: q, mode: "choice", selectedOptionId: correct ? "a" : "b", correct, createdAt };
}

function recallAttempt({ id, sessionId = id, q = question(), createdAt, rating }) {
  return { id, sessionId, question: q, mode: "recall", rating, createdAt };
}

test("groups by question revision and practice mode, then keeps only difficult history", () => {
  const q = question();
  const attempts = [
    choiceAttempt({ id: "choice-old", q, createdAt: "2026-01-01T00:00:00.000Z", correct: false }),
    choiceAttempt({ id: "choice-new", q, createdAt: "2026-01-02T00:00:00.000Z", correct: true }),
    recallAttempt({ id: "recall-old", q, createdAt: "2026-01-03T00:00:00.000Z", rating: "uncertain" }),
    recallAttempt({ id: "recall-new", q, createdAt: "2026-01-04T00:00:00.000Z", rating: "remembered" }),
    choiceAttempt({ id: "remembered-choice", q: question("q-good"), createdAt: "2026-01-05T00:00:00.000Z", correct: true }),
    choiceAttempt({ id: "new-revision", q: question("q-1", 2), createdAt: "2026-01-06T00:00:00.000Z", correct: false })
  ];
  const history = buildNotesHistory(attempts);

  assert.equal(history.length, 3);
  assert.deepEqual(history.map((entry) => entry.key), [
    "q-1@2@choice",
    "q-1@1@recall",
    "q-1@1@choice"
  ]);

  const choice = history.find((entry) => entry.key === "q-1@1@choice");
  assert.equal(choice.status, "resolved");
  assert.equal(choice.attempts.length, 2);
  assert.equal(choice.needsReviewCount, 1);
  assert.equal(choice.latestAttempt.correct, true);

  const recall = history.find((entry) => entry.key === "q-1@1@recall");
  assert.equal(recall.status, "resolved");
  assert.equal(recall.latestAttempt.rating, "remembered");
  assert.equal(recall.needsReviewCount, 1);
  assert.equal(notesHistoryKey(recall.latestAttempt), "q-1@1@recall");
});

test("pending view and all view distinguish current status without mixing modes", () => {
  const q = question();
  const history = buildNotesHistory([
    choiceAttempt({ id: "choice-wrong", q, createdAt: "2026-02-01T00:00:00.000Z", correct: false }),
    choiceAttempt({ id: "choice-right", q, createdAt: "2026-02-02T00:00:00.000Z", correct: true }),
    recallAttempt({ id: "recall-uncertain", q, createdAt: "2026-02-03T00:00:00.000Z", rating: "uncertain" }),
    recallAttempt({ id: "recall-forgotten", q, createdAt: "2026-02-04T00:00:00.000Z", rating: "forgotten" })
  ]);

  assert.deepEqual(filterNotesHistory(history).map((entry) => entry.key), ["q-1@1@recall"]);
  assert.deepEqual(filterNotesHistory(history, { view: "all" }).map((entry) => entry.key), ["q-1@1@recall", "q-1@1@choice"]);
  assert.equal(notesAttemptNeedsReview(history[0].latestAttempt), true);
  assert.equal(notesAttemptNeedsReview(history[1].latestAttempt), false);
});

test("lists only recorded works across books and filters by work without changing snapshots", () => {
  const first = question("q-1", 1, "book-1", "work-1");
  const second = question("q-2", 1, "book-2", "work-2");
  const attempts = [
    choiceAttempt({ id: "first", q: first, createdAt: "2026-03-01T00:00:00.000Z", correct: false }),
    choiceAttempt({ id: "second", q: second, createdAt: "2026-03-02T00:00:00.000Z", correct: false })
  ];
  const before = structuredClone(attempts);
  const history = buildNotesHistory(attempts);

  assert.deepEqual(notesHistoryWorks([], "zh-CN"), []);
  assert.deepEqual(notesHistoryWorks(history, "zh-CN"), [
    { id: "work-1", label: "劝学" },
    { id: "work-2", label: "师说" }
  ]);
  assert.deepEqual(filterNotesHistory(history).map((entry) => entry.question.id), ["q-2", "q-1"]);
  assert.deepEqual(filterNotesHistory(history, { workId: "work-2" }).map((entry) => entry.question.id), ["q-2"]);
  assert.equal(filterNotesHistory(history, { workId: "work-missing" }).length, 0);
  assert.deepEqual(attempts, before);
});

test("combines text search, mode and resolved status", () => {
  const q = { ...question("q-1"), target: { text: "学而时习" }, sentence: "学而时习之，不亦说乎？" };
  const history = buildNotesHistory([
    choiceAttempt({ id: "wrong", q, createdAt: "2026-03-01", correct: false }),
    choiceAttempt({ id: "right", q, createdAt: "2026-03-02", correct: true }),
    recallAttempt({ id: "forgotten", q, createdAt: "2026-03-03", rating: "forgotten" })
  ]);

  assert.deepEqual(filterNotesHistory(history, { view: "resolved", search: "  不亦说乎？　劝学 " }).map((entry) => entry.mode), ["choice"]);
  assert.deepEqual(notesHistoryWorks(history, "zh-CN"), [{ id: "work-1", label: "劝学" }]);
  assert.equal(filterNotesHistory(history, { view: "all", mode: "recall", search: "学而时习" }).length, 1);
  assert.equal(filterNotesHistory(history, { view: "all", search: "《劝学》 习之不亦" }).length, 2);
  assert.equal(filterNotesHistory(history, { view: "all", search: "乎劝学" }).length, 0);
  assert.equal(filterNotesHistory(history, { mode: "choice", search: "学而时习" }).length, 0);
});

test("orders by difficulty while retaining recency for ties", () => {
  const repeated = question("q-repeated");
  const history = buildNotesHistory([
    choiceAttempt({ id: "first", q: repeated, createdAt: "2026-03-01", correct: false }),
    choiceAttempt({ id: "second", q: repeated, createdAt: "2026-03-02", correct: false }),
    recallAttempt({ id: "recent", q: question("q-recent"), createdAt: "2026-03-03", rating: "uncertain" }),
    recallAttempt({ id: "latest", q: question("q-latest"), createdAt: "2026-03-04", rating: "forgotten" })
  ]);

  assert.deepEqual(filterNotesHistory(history, { sort: "difficulty" }).map((entry) => entry.question.id),
    ["q-repeated", "q-latest", "q-recent"]);
  assert.deepEqual(history.map((entry) => entry.question.id), ["q-latest", "q-recent", "q-repeated"]);
});
