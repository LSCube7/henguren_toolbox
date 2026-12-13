import { englishHistory } from "./english-sync.ts";
import { mergeStoredNotes, notesCount, type StoredNotes } from "./notes-sync.ts";
import type { MasteryRecord } from "./mastery.ts";
import type { WrongBookSnapshot } from "./types.ts";
import type { VocabSyncSnapshot } from "./vocab-sync.ts";

export const guestLearningOwner = "guest";
export function accountLearningOwner(userId: string) { return `account:${JSON.stringify(userId)}`; }

export type LearningPartition = {
  english?: import("./english-quiz").LocalEnglish;
  owner: string;
  wrongbook: WrongBookSnapshot;
  masteryRecords: MasteryRecord[];
  noteRounds?: StoredNotes;
  uploaded?: VocabSyncSnapshot;
  sync?: { enabled: boolean; preferenceSet?: boolean; localVersion: number; confirmedVersion: number; notesVersion?: number; confirmedNotesVersion?: number; lastSuccessAt?: string; lastCloudVersion?: string; lastCheckAt?: number; introductionSeen?: boolean };
};

type LearningSync = NonNullable<LearningPartition["sync"]>;

export function hasPendingLearning(sync: LearningPartition["sync"]) {
  return Boolean(sync && (sync.localVersion !== sync.confirmedVersion ||
    (sync.notesVersion ?? 0) !== (sync.confirmedNotesVersion ?? 0)));
}

// Submitted events are immutable and append-only. Advancing the local cursor,
// reshuffling a session or importing an identical history must not queue a write.
export function trackNotesChange(before: StoredNotes | undefined, next: LearningPartition) {
  if (!next.sync || next.owner === guestLearningOwner || notesCount(before) === notesCount(next.noteRounds)) return;
  next.sync = { ...next.sync, notesVersion: (next.sync.notesVersion ?? 0) + 1 };
}

// Both histories travel together on a full sync. Keep the existing watermark
// so a vocabulary-only upload never acknowledges either pending history.
export function trackEnglishChange(before: LearningPartition["english"], next: LearningPartition) {
  if (!next.sync || next.owner === guestLearningOwner || before === next.english) return;
  // Edits, early completion and deletion markers can change without changing the count.
  if (JSON.stringify(englishHistory(before)) === JSON.stringify(englishHistory(next.english))) return;
  next.sync = { ...next.sync, notesVersion: (next.sync.notesVersion ?? 0) + 1 };
}

export function confirmLearningUpload(current: LearningSync, sentVersion: number, sentNotesVersion: number | undefined, cloudVersion?: string): LearningSync {
  return {
    ...current,
    confirmedVersion: sentVersion,
    ...(sentNotesVersion === undefined ? {} : { confirmedNotesVersion: sentNotesVersion }),
    // A vocabulary-only operation may have skipped remote note attempts.
    lastCloudVersion: sentNotesVersion === undefined ? undefined : cloudVersion,
    lastSuccessAt: new Date().toISOString(),
    lastCheckAt: Date.now()
  };
}

export function adoptGuestNotes(account: StoredNotes | undefined, guest: StoredNotes | undefined) {
  if (!guest) return { notes: account, remaining: undefined };
  const merged = mergeStoredNotes(account, guest);
  const active = merged.session && merged.session.index < merged.session.questions.length;
  const pending = guest.session && guest.session.index < guest.session.questions.length;
  // Keep a second unfinished round resumable in its original partition.
  const keepGuest = active && pending && merged.session?.id !== guest.session?.id;
  return {
    notes: !active && pending ? mergeStoredNotes(guest, merged) : merged,
    remaining: keepGuest ? { ...guest, rounds: guest.rounds.filter((a) => a.id === guest.session?.id) } : undefined
  };
}

/** Legacy false also represented a default, so only marked choices override the new default. */
export function withLearningSyncDefaults(partition: LearningPartition): LearningPartition {
  const account = partition.owner.startsWith("account:");
  if (!account && !partition.sync) return partition;
  return {
    ...partition,
    sync: {
      localVersion: 0,
      confirmedVersion: -1,
      ...partition.sync,
      enabled: account ? partition.sync?.preferenceSet === true ? partition.sync.enabled : true : false
    }
  };
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([, entry]) => entry !== undefined).sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => [key, stableValue(entry)]));
  return value;
}
function same(left: unknown, right: unknown) { return JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right)); }

/** Remove complete, unchanged word pairs only. Never create cloud deletion events. */
export function removeUploadedLearning(partition: LearningPartition): LearningPartition {
  const uploaded = partition.uploaded;
  if (!uploaded) return partition;
  const cloudWords = new Map(uploaded.records.map((record) => [record.id, record]));
  const cloudMastery = new Map(uploaded.masteryRecords.map((record) => [record.id, record]));
  const localMastery = new Map(partition.masteryRecords.map((record) => [record.id, record]));
  const removable = new Set(partition.wrongbook.records.filter((record) =>
    same(record, cloudWords.get(record.id)) && same(localMastery.get(record.id), cloudMastery.get(record.id))
  ).map((record) => record.id));
  const keepDeletions = (field: "deletedRecords" | "deletedBatches") => partition.wrongbook[field]
    .filter((entry) => !uploaded[field].some((confirmed) => same(entry, confirmed)));
  return {
    ...partition,
    wrongbook: { ...partition.wrongbook, records: partition.wrongbook.records.filter((record) => !removable.has(record.id)),
      deletedRecords: keepDeletions("deletedRecords"), deletedBatches: keepDeletions("deletedBatches") },
    masteryRecords: partition.masteryRecords.filter((record) => !removable.has(record.id)),
    sync: partition.sync ? { ...partition.sync, lastCloudVersion: undefined, lastCheckAt: undefined } : undefined,
    uploaded: undefined
  };
}
