import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { currentNotesRound, replaceNotesRound, notesScope, mergeNotesHistory, packNotesHistory, parseNotesHistory, unpackNotesHistory } from "./notes-sync.ts";
import { hasNotesChoices, parseNotesPack, parseNotesQuestion, pickNotesQuestions } from "./notes-quiz.ts";

const directory = new URL("../assets/js/notes/", import.meta.url);
const read = async (name) => JSON.parse(await readFile(new URL(name, directory), "utf8"));
const manifest = await read("manifest.json");
const index = await read("source-index.json");
const pack = await read("lunyu-12.json");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const canonical = (value) => value === null || typeof value !== "object" ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;

test("all published revisions round-trip by reference through local, backup and cloud history", async () => {
  const history = await read("history.json");
  const lookup = new Map();
  const attempts = [];
  for (const entry of [...history, ...manifest]) {
    const file = history.includes(entry) ? `${entry.id}.v${entry.version}.json` : `${entry.id}.json`;
    const bytes = await readFile(new URL(file, directory));
    assert.equal(hash(bytes), entry.sha256);
    assert.equal(bytes.byteLength, entry.bytes);
    const { questions } = parseNotesPack(JSON.parse(bytes));
    for (const q of questions) {
      lookup.set(q.id + "@" + q.packVersion, q);
      for (const mode of hasNotesChoices(q) ? ["choice", "recall"] : ["recall"]) {
        const sessionId = entry.id + "-" + entry.version + "-" + mode;
        const question = q.options ? { ...q, options: [...q.options].reverse() } : q;
        attempts.push({
          sessionId, id: sessionId + ":" + q.id, mode, question,
          createdAt: new Date(1700000000000 + attempts.length).toISOString(),
          ...(mode === "choice" ? { selectedOptionId: q.correctOptionId, correct: true } : { rating: "uncertain" })
        });
      }
    }
  }
  const encoded = JSON.stringify(packNotesHistory(attempts));
  assert.doesNotMatch(encoded, /sentence|options|correctOptionId|explanation|sourceHash|sessionId/);
  assert.ok(Buffer.byteLength(encoded) < Buffer.byteLength(JSON.stringify(attempts)) / 10);
  const data = parseNotesHistory(JSON.parse(encoded));
  const choice = notesScope(data, manifest, "choice");
  assert.equal(choice.practiced, manifest.reduce((total, work) => total + work.choiceCount, 0));
  assert.equal(choice.pendingIds.size, 0);
  assert.equal(notesScope(data, manifest, "recall").pendingIds.size, manifest.reduce((total, work) => total + work.questionCount, 0));
  const partial = packNotesHistory(attempts.slice(0, 3));
  assert.deepEqual(mergeNotesHistory([partial, data, partial]), data);
  assert.deepEqual(unpackNotesHistory(data, (id, version) => lookup.get(id + "@" + version)).attempts, attempts);
});

test("setup uses compact history, selected works and latest answers without loading other rounds", () => {
  const q = parseNotesPack(pack).questions[0];
  const selected = manifest.filter((m) => m.id === pack.id);
  const timestamp = "2026-01-01T00:00:00.000Z";
  const wrong = {
    id: "first:" + q.id, sessionId: "first", question: { ...q, options: [...q.options].reverse() },
    mode: "choice", selectedOptionId: q.options.find((item) => item.id !== q.correctOptionId).id,
    correct: false, createdAt: timestamp
  };
  const first = packNotesHistory([wrong]);
  assert.equal(notesScope(first, [], "choice").practiced, 0);
  assert.equal(notesScope(first, selected, "recall").practiced, 0);
  assert.deepEqual([...notesScope(first, selected, "choice").pendingWorks], [pack.id]);
  const outdated = structuredClone(first);
  outdated.rounds[0].events[0][2]++;
  assert.equal(notesScope(outdated, selected, "choice").practiced, 0);
  const session = { id: "second", questions: [q], index: 0, mode: "choice", createdAt: timestamp, updatedAt: timestamp };
  const correct = {
    ...wrong, sessionId: session.id, id: session.id + ":" + q.id, question: q,
    selectedOptionId: q.correctOptionId, correct: true, createdAt: "2026-01-01T00:01:00.000Z"
  };
  const stored = replaceNotesRound({ ...first, session: null }, { schemaVersion: 1, attempts: [correct], session });
  assert.deepEqual(stored.rounds[0], first.rounds[0]);
  assert.deepEqual(currentNotesRound(stored).rounds.map((round) => round.id), ["second"]);
  assert.equal(notesScope(stored, selected, "choice").practiced, 1);
  assert.equal(notesScope(stored, selected, "choice").pendingIds.size, 0);
});

test("published packs match manifests, immutable sources and reviewed annotation references", async () => {
  const sources = new Map();
  for (const source of index.sources) {
    const bytes = await readFile(new URL(source.file, directory));
    assert.equal(hash(bytes), source.sha256, `Source changed: ${source.file}; reconcile IDs and re-review first`);
    sources.set(source.file, JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")));
  }
  assert.equal(new Set(index.annotations.map((a) => a.annotationId)).size, index.annotations.length);
  const referenceById = new Map(index.annotations.map((reference) => [reference.annotationId, reference]));
  const sourceLocations = new Set();
  for (const reference of index.annotations) {
    const pointer = /^\/items\/(\d+)\/annotations\/(\d+)$/.exec(reference.rawPointer);
    assert.ok(pointer);
    const annotation = sources.get(reference.rawFile)?.items[Number(pointer[1])]?.annotations[Number(pointer[2])];
    assert.ok(annotation);
    assert.equal(reference.sourceHash, hash(canonical(annotation)));
    assert.equal(reference.term, annotation.term);
    assert.ok(reference.reason);
    assert.ok(["included", "deferred"].includes(reference.disposition));
    sourceLocations.add(reference.rawFile + reference.rawPointer);
  }
  const sourceSize = [...sources.values()].flatMap((source) => source.items).reduce((sum, work) => sum + work.annotations.length, 0);
  assert.equal(sourceLocations.size, sourceSize);
  assert.equal(index.annotations.length, sourceSize);
  const seen = new Set();
  const works = new Set();
  for (const entry of manifest) {
    assert.match(entry.id, /^[a-z0-9-]+$/);
    const bytes = await readFile(new URL(`${entry.id}.json`, directory));
    assert.equal(hash(bytes), entry.sha256);
    const parsed = parseNotesPack(JSON.parse(bytes.toString("utf8")));
    assert.equal(parsed.questions.length, entry.questionCount);
    assert.equal(parsed.questions.filter(hasNotesChoices).length, entry.choiceCount);
    assert.equal(entry.choiceCount, entry.questionCount, `${entry.title} is missing reviewed choices`);
    assert.equal(parsed.version, entry.version);
    assert.equal(parsed.id, entry.id);
    assert.equal(parsed.bookId, entry.bookId);
    assert.equal(parsed.book, entry.book);
    assert.equal(parsed.title, entry.title);
    const workKey = JSON.stringify([parsed.book, parsed.title]);
    assert.ok(!works.has(workKey), "Each published work must have a single pack");
    works.add(workKey);
    for (const question of parsed.questions) {
      assert.ok(!seen.has(question.id)); seen.add(question.id);
      const reference = referenceById.get(question.annotationId);
      assert.ok(reference);
      assert.equal(reference.disposition, "included");
      const source = sources.get(reference.rawFile);
      const pointer = /^\/items\/(\d+)\/annotations\/(\d+)$/.exec(reference.rawPointer);
      assert.ok(pointer);
      assert.ok(source);
      const sourceWork = source.items[Number(pointer[1])];
      const annotation = sourceWork?.annotations[Number(pointer[2])];
      assert.ok(annotation);
      assert.equal(source.book, parsed.book);
      assert.equal(sourceWork.title, parsed.title);
      if (reference.pdfPage !== undefined) {
        const bookReference = index.sources.find((book) => book.file === reference.rawFile);
        assert.equal(reference.pdfPage, annotation.textbook_page + bookReference.pdfPageOffset);
      }
      if (reference.reviewMethod) {
        assert.equal(question.sentence, reference.displayOverride?.sentence ?? annotation.sentence.trim());
        if (reference.displayOverride?.occurrence) {
          let position = -1;
          for (let n = 0; n < reference.displayOverride.occurrence; n += 1) {
            position = question.sentence.indexOf(question.target.text, position + 1);
            assert.notEqual(position, -1);
          }
          assert.equal(question.target.start, position);
        } else {
          assert.equal(question.sentence.indexOf(question.target.text), question.target.start);
          assert.equal(question.sentence.lastIndexOf(question.target.text), question.target.start);
        }
        assert.equal(reference.pdfPage === undefined, reference.reviewMethod === "json");
      }
      assert.equal(hash(canonical(annotation)), reference.sourceHash);
      assert.equal(question.sourceHash, reference.sourceHash);
      assert.equal(question.noteId, reference.noteId);
      assert.equal(question.target.text, reference.displayOverride?.target ?? annotation.term);
      assert.equal(question.definition, annotation.definition);
      assert.equal(question.sourceNoteDefinition, annotation.source_note_definition);
      assert.equal(question.sourceNoteTerm, annotation.source_note_term);
      assert.equal(question.textbookPage, annotation.textbook_page);
      assert.equal(question.sourceNoteLabel, annotation.source_note_label);
      assert.equal(annotation.needs_review, false);
    }
  }
  assert.equal(seen.size, index.annotations.filter((a) => a.disposition === "included").length);
  const sourceWorks = [...sources.values()].flatMap((source) => source.items.map((work) => JSON.stringify([source.book, work.title])));
  assert.deepEqual([...works].sort(), sourceWorks.sort());
});

test("rejects unreviewed questions, missing footnotes, bad answer and overlapping choices", () => {
  const q = structuredClone(pack.questions[0]);
  assert.throws(() => parseNotesQuestion({ ...q, needsReview: true }));
  assert.throws(() => parseNotesQuestion({ ...q, review: { ...q.review, status: "draft" } }));
  assert.throws(() => parseNotesQuestion({ ...q, sourceNoteDefinition: "" }));
  assert.throws(() => parseNotesQuestion({ ...q, correctOptionId: "missing" }));
  q.options[1].text = q.options[0].text + "。";
  assert.throws(() => parseNotesQuestion(q), /DUPLICATE_OPTION/);
});

test("exact targets distinguish repeated characters and use UTF16 offsets", () => {
  const q = structuredClone(pack.questions.find((q) => q.target.text === "而"));
  assert.ok(q.sentence.split("而").length > 2);
  assert.equal(parseNotesQuestion(q).target.start, q.sentence.indexOf("而"));
  q.sentence = "😀" + q.sentence;
  assert.throws(() => parseNotesQuestion(q), /INVALID_TARGET/);
  q.target.start += 2; q.target.end += 2;
  assert.equal(parseNotesQuestion(q).target.text, "而");
});

test("sessions draw without duplicates, keep authored answers and leave the bank unchanged", () => {
  const before = JSON.stringify(pack);
  const selected = pickNotesQuestions([...pack.questions, ...pack.questions], 999, () => 0.4);
  assert.equal(selected.length, pack.questions.length);
  assert.equal(new Set(selected.map((q) => q.id)).size, selected.length);
  for (const q of selected) assert.ok(q.options.some((o) => o.id === q.correctOptionId));
  assert.equal(JSON.stringify(pack), before);
  assert.deepEqual(pickNotesQuestions([], 10), []);
  assert.deepEqual(pickNotesQuestions(pack.questions, 0), []);
  assert.equal(pickNotesQuestions(pack.questions, 5).length, 5);
});

test("question ordering separates shared footnotes and contexts when an alternative exists", () => {
  const a = pack.questions[0], b = { ...a, id: "second" }, c = pack.questions.find((q) => q.sentence !== a.sentence && q.noteId !== a.noteId);
  const selected = pickNotesQuestions([a,b,c], 3, () => 0.99);
  assert.equal(selected[1].id, c.id);
});

test("supports recall-only, sentence and alternate-character prompts without weakening choice validation", async () => {
  const q = (await read("jingnv.json")).questions.find((item) => item.promptKind === "character");
  assert.ok(q && hasNotesChoices(q));
  // Recreate a recall-only question from a saved session before the choice expansion.
  delete q.options;
  delete q.correctOptionId;
  assert.deepEqual(parseNotesQuestion(q), q);
  assert.equal(hasNotesChoices(q), false);
  assert.deepEqual(pickNotesQuestions([q], 1), [q]);
  assert.throws(() => parseNotesQuestion({ ...q, correctOptionId: "missing" }), /FOUR_OPTIONS_REQUIRED/);
  const choice = pack.questions.find((item) => item.options);
  assert.equal(hasNotesChoices(choice), true);
  assert.throws(() => parseNotesQuestion({ ...q, options: choice.options }), /INVALID_TEXT/);
  assert.throws(() => parseNotesQuestion({ ...q, promptKind: "unknown" }), /INVALID_PROMPT_KIND/);
  assert.equal(parseNotesQuestion(pack.questions.find((item) => item.id === "lunyu-12-q004")).promptKind, "sentence");
});
