import assert from "node:assert/strict";
import test from "node:test";
import { accountLearningOwner, confirmLearningUpload, hasPendingLearning, trackNotesChange, guestLearningOwner, removeUploadedLearning, withLearningSyncDefaults } from "./learning-ownership.ts";

const syncedAt = "2026-02-01T00:00:00.000Z";
const nextReviewAt = "2026-02-02T00:00:00.000Z";

function wrongRecord(overrides = {}) {
  return {
    id: "unit:alpha",
    word: "alpha",
    sourceName: "unit",
    wrongCount: 1,
    wrongAttempts: [{ id: "attempt-alpha", clientId: "device-a", createdAt: syncedAt }],
    createdAt: syncedAt,
    updatedAt: syncedAt,
    ...overrides
  };
}

function masteryRecord(overrides = {}) {
  return {
    id: "unit:alpha",
    level: "reviewing",
    correctStreak: 2,
    reviewCount: 4,
    lastReviewedAt: syncedAt,
    nextReviewAt,
    updatedAt: syncedAt,
    wrongAttemptIds: ["attempt-alpha"],
    ...overrides
  };
}

function snapshot(overrides = {}) {
  return {
    schemaVersion: 2,
    learningSchemaVersion: 1,
    userId: "account-1",
    clientId: "device-a",
    updatedAt: syncedAt,
    records: [],
    deletedRecords: [],
    deletedBatches: [],
    masteryRecords: [],
    ...overrides
  };
}

function partition(overrides = {}) {
  return {
    owner: accountLearningOwner("account-1"),
    wrongbook: {
      schemaVersion: 2,
      userId: "local",
      clientId: "device-a",
      updatedAt: syncedAt,
      records: [],
      deletedRecords: [],
      deletedBatches: []
    },
    masteryRecords: [],
    ...overrides
  };
}

test("only submitted attempts queue account sync and a words-only upload cannot confirm them", () => {
  const before = { version: 2, rounds: [], session: null };
  const local = partition({ sync: { enabled: true, localVersion: 2, confirmedVersion: 2 }, noteRounds: { ...before, session: { index: 1 } } });
  trackNotesChange(before, local);
  assert.equal(hasPendingLearning(local.sync), false);
  const round = { id: "one", mode: "recall", events: [["lunyu-12-q001", 2, 1, "0123", 1, "uncertain"]] };
  local.noteRounds = { ...before, rounds: [round] };
  trackNotesChange(before, local);
  assert.equal(local.sync.notesVersion, 1);
  assert.equal(hasPendingLearning(local.sync), true);
  const vocabOnly = confirmLearningUpload(local.sync, 2, undefined, "etag-word");
  assert.equal(hasPendingLearning(vocabOnly), true);
  assert.equal(vocabOnly.lastCloudVersion, undefined);
  const submitted = local.noteRounds;
  local.noteRounds = { ...before, rounds: [round, { ...round, id: "two" }] };
  trackNotesChange(submitted, local);
  const concurrent = confirmLearningUpload(local.sync, 2, 1, "etag-before-second");
  assert.equal(hasPendingLearning(concurrent), true);
  assert.equal(concurrent.notesVersion, 2);
  const synced = confirmLearningUpload(concurrent, 2, 2, "etag-both");
  assert.equal(hasPendingLearning(synced), false);
  assert.equal(synced.lastCloudVersion, "etag-both");
  const guest = partition({ owner: guestLearningOwner, noteRounds: submitted });
  trackNotesChange(before, guest);
  assert.equal(guest.sync, undefined);
});

test("does not clear local learning before an upload is confirmed", () => {
  const localRecord = wrongRecord();
  const localMastery = masteryRecord();
  const local = partition({
    wrongbook: { ...partition().wrongbook, records: [localRecord] },
    masteryRecords: [localMastery]
  });

  const result = removeUploadedLearning(local);

  assert.strictEqual(result, local);
  assert.deepEqual(result.wrongbook.records, [localRecord]);
  assert.deepEqual(result.masteryRecords, [localMastery]);
});

test("clears the complete local word pair only when the confirmed upload matches", () => {
  const localRecord = wrongRecord();
  const localMastery = masteryRecord();
  const uploaded = snapshot({
    records: [structuredClone(localRecord)],
    masteryRecords: [structuredClone(localMastery)]
  });
  const local = partition({
    wrongbook: { ...partition().wrongbook, records: [localRecord] },
    masteryRecords: [localMastery],
    uploaded
  });

  const result = removeUploadedLearning(local);

  assert.deepEqual(result.wrongbook.records, []);
  assert.deepEqual(result.masteryRecords, []);
  assert.deepEqual(result.wrongbook.deletedRecords, []);
  assert.deepEqual(result.wrongbook.deletedBatches, []);
  assert.equal(result.uploaded, undefined);
});

test("keeps the whole word when local mastery changed after the uploaded snapshot", () => {
  const localRecord = wrongRecord();
  const uploadedMastery = masteryRecord();
  const localMastery = masteryRecord({ correctStreak: 3, level: "mastered", updatedAt: nextReviewAt });
  const local = partition({
    wrongbook: { ...partition().wrongbook, records: [localRecord] },
    masteryRecords: [localMastery],
    uploaded: snapshot({ records: [structuredClone(localRecord)], masteryRecords: [uploadedMastery] })
  });

  const result = removeUploadedLearning(local);

  assert.deepEqual(result.wrongbook.records, [localRecord]);
  assert.deepEqual(result.masteryRecords, [localMastery]);
});

test("keeps the whole word when its wrongbook record changed after upload", () => {
  const uploadedRecord = wrongRecord();
  const localRecord = wrongRecord({
    wrongCount: 2,
    wrongAttempts: [
      ...wrongRecord().wrongAttempts,
      { id: "attempt-alpha-2", clientId: "device-a", createdAt: nextReviewAt }
    ],
    updatedAt: nextReviewAt
  });
  const localMastery = masteryRecord();
  const local = partition({
    wrongbook: { ...partition().wrongbook, records: [localRecord] },
    masteryRecords: [localMastery],
    uploaded: snapshot({ records: [uploadedRecord], masteryRecords: [structuredClone(localMastery)] })
  });

  const result = removeUploadedLearning(local);

  assert.deepEqual(result.wrongbook.records, [localRecord]);
  assert.deepEqual(result.masteryRecords, [localMastery]);
});

test("removes only deletion markers already present in the confirmed upload", () => {
  const confirmedRecordDeletion = {
    id: "unit:deleted-alpha",
    clientId: "device-a",
    deletedAt: syncedAt,
    deletedAttemptIds: ["attempt-deleted-alpha"]
  };
  const newRecordDeletion = {
    id: "unit:deleted-beta",
    clientId: "device-a",
    deletedAt: nextReviewAt,
    deletedAttemptIds: ["attempt-deleted-beta"]
  };
  const confirmedBatchDeletion = {
    id: "test-1",
    clientId: "device-a",
    deletedAt: syncedAt,
    deletedAttemptIds: ["attempt-batch-1"]
  };
  const newBatchDeletion = {
    id: "test-2",
    clientId: "device-a",
    deletedAt: nextReviewAt,
    deletedAttemptIds: ["attempt-batch-2"]
  };
  const local = partition({
    wrongbook: {
      ...partition().wrongbook,
      deletedRecords: [confirmedRecordDeletion, newRecordDeletion],
      deletedBatches: [confirmedBatchDeletion, newBatchDeletion]
    },
    uploaded: snapshot({
      deletedRecords: [structuredClone(confirmedRecordDeletion)],
      deletedBatches: [structuredClone(confirmedBatchDeletion)]
    })
  });

  const result = removeUploadedLearning(local);

  assert.deepEqual(result.wrongbook.deletedRecords, [newRecordDeletion]);
  assert.deepEqual(result.wrongbook.deletedBatches, [newBatchDeletion]);
});

test("does not create deletion events when it clears an uploaded word", () => {
  const localRecord = wrongRecord();
  const localMastery = masteryRecord();
  const local = partition({
    wrongbook: { ...partition().wrongbook, records: [localRecord] },
    masteryRecords: [localMastery],
    uploaded: snapshot({ records: [structuredClone(localRecord)], masteryRecords: [structuredClone(localMastery)] })
  });

  const result = removeUploadedLearning(local);

  assert.deepEqual(result.wrongbook.deletedRecords, []);
  assert.deepEqual(result.wrongbook.deletedBatches, []);
});

test("assigns a distinct stable owner marker to each account", () => {
  const owners = ["alice", "bob", "a:b", "a\"b", "用户"].map(accountLearningOwner);

  assert.equal(new Set(owners).size, owners.length);
  assert.equal(accountLearningOwner("alice"), accountLearningOwner("alice"));
  assert.notEqual(accountLearningOwner("alice"), guestLearningOwner);
});

test("cleanup invalidates cloud observation so automatic sync can restore the removed local copy", () => {
  const local = partition({ uploaded: snapshot(), sync: { enabled: true, localVersion: 7, confirmedVersion: 7, lastCloudVersion: "etag-1", lastCheckAt: 100 } });
  const result = removeUploadedLearning(local);
  assert.equal(result.sync.enabled, true);
  assert.equal(result.sync.localVersion, 7);
  assert.equal(result.sync.confirmedVersion, 7);
  assert.equal(result.sync.lastCloudVersion, undefined);
  assert.equal(result.sync.lastCheckAt, undefined);
});

test("defaults account sync to enabled without changing learning content", () => {
  const local = partition();
  const result = withLearningSyncDefaults(local);
  assert.deepEqual(result.sync, { enabled: true, localVersion: 0, confirmedVersion: -1 });
  assert.strictEqual(result.wrongbook, local.wrongbook);
  assert.strictEqual(result.masteryRecords, local.masteryRecords);
  assert.equal(local.sync, undefined);
});

test("preserves explicit account preferences, versions, and local metadata", () => {
  for (const enabled of [false, true]) {
    const sync = { enabled, preferenceSet: true, localVersion: 7, confirmedVersion: 4, lastCloudVersion: "etag", introductionSeen: true };
    assert.deepEqual(withLearningSyncDefaults(partition({ sync })).sync, sync);
  }
  assert.deepEqual(withLearningSyncDefaults(partition({ sync: { localVersion: 3, confirmedVersion: 2 } })).sync,
    { enabled: true, localVersion: 3, confirmedVersion: 2 });
});

test("upgrades unmarked legacy defaults after local edits or manual sync without losing data", () => {
  for (const metadata of [
    { localVersion: 3, confirmedVersion: 0 },
    { localVersion: 3, confirmedVersion: 3, lastSuccessAt: "2026-11-01T00:00:00.000Z", lastCloudVersion: "legacy-etag", lastCheckAt: 123 }
  ]) {
    const local = partition({ sync: { enabled: false, ...metadata }, uploaded: snapshot() });
    const result = withLearningSyncDefaults(local);
    assert.deepEqual(result.sync, { enabled: true, ...metadata });
    assert.strictEqual(result.wrongbook, local.wrongbook);
    assert.strictEqual(result.masteryRecords, local.masteryRecords);
    assert.strictEqual(result.uploaded, local.uploaded);
    assert.equal(result.sync.introductionSeen, undefined);
    assert.deepEqual(withLearningSyncDefaults(result), result);
    assert.equal(local.sync.enabled, false);
  }
});

test("never enables automatic sync for the guest partition", () => {
  const guest = partition({ owner: guestLearningOwner });
  assert.equal(withLearningSyncDefaults(guest).sync, undefined);
  const result = withLearningSyncDefaults({ ...guest, sync: { enabled: true, localVersion: 9, confirmedVersion: 3 } });
  assert.deepEqual(result.sync, { enabled: false, localVersion: 9, confirmedVersion: 3 });
});
