import type { MasteryRecord } from "./mastery.ts";
import { preferredMasteryRecord } from "./mastery.ts";
import type { WrongBookSnapshot } from "./types.ts";
import { mergeWrongBooks, normalizeWrongBook, planMasteryReconciliation } from "./wrongbook.ts";

import { mergeEnglishHistory, parseEnglishHistory, type EnglishHistory } from "./english-sync.ts";
import { mergeNotesHistory, parseNotesHistory, type NotesSyncSnapshot } from "./notes-sync.ts";

// Additive extension keeps the existing v2 wrongbook and old clients readable.
export type VocabSyncSnapshot = WrongBookSnapshot & {
  learningSchemaVersion: 1;
  masteryRecords: MasteryRecord[];
  revision?: string;
  notes?: NotesSyncSnapshot;
  english?: EnglishHistory;
};
export const maxSyncBytes = 5 * 1024 * 1024;

export class SyncOperationError extends Error {
  code: string;
  status: number;
  constructor(code: string, status = 500) {
    super(`单词学习同步失败，请重试。调试信息：模块 vocab-sync，错误类型 ${code}。`);
    this.name = "SyncOperationError";
    this.code = code;
    this.status = status;
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
function timestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function parseVocabSnapshot(value: unknown, userId: string, source: "cloud" | "replica" = "replica"): VocabSyncSnapshot {
  if (!object(value) || !Array.isArray(value.records)) throw new SyncOperationError("INVALID_SNAPSHOT", 400);
  if ((value.schemaVersion !== undefined && value.schemaVersion !== 1 && value.schemaVersion !== 2) ||
      (value.learningSchemaVersion !== undefined && value.learningSchemaVersion !== 1)) {
    throw new SyncOperationError("UNSUPPORTED_VERSION", 400);
  }
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > maxSyncBytes) throw new SyncOperationError("SNAPSHOT_TOO_LARGE", 413);
  const records = value.records;
  if (records.some((record) => !object(record) || typeof record.word !== "string" || !record.word.trim() ||
    (record.wrongCount !== undefined && (!Number.isSafeInteger(record.wrongCount) || Number(record.wrongCount) < 0)) ||
    (record.createdAt !== undefined && !timestamp(record.createdAt)) ||
    (record.updatedAt !== undefined && !timestamp(record.updatedAt)) ||
    (record.sourceName !== undefined && typeof record.sourceName !== "string") ||
    (record.wrongAttempts !== undefined && (!Array.isArray(record.wrongAttempts) || record.wrongAttempts.some((attempt) =>
      !object(attempt) || typeof attempt.id !== "string" || !attempt.id || !timestamp(attempt.createdAt)))))) {
    throw new SyncOperationError("INVALID_WRONGBOOK", 400);
  }
  // Bound legacy count expansion before normalization synthesizes missing events.
  const expandedCount = records.reduce((total, record) => total + Math.max(
    Number(record.wrongCount ?? 0), Array.isArray(record.wrongAttempts) ? record.wrongAttempts.length : 0,
    Array.isArray(record.testNos) ? record.testNos.length : 0
  ), 0);
  if (expandedCount > 50_000) throw new SyncOperationError("SNAPSHOT_TOO_LARGE", 413);
  for (const field of ["deletedRecords", "deletedBatches"]) {
    if (value[field] !== undefined && (!Array.isArray(value[field]) || value[field].some((entry) =>
      !object(entry) || typeof entry.id !== "string" || !entry.id || !timestamp(entry.deletedAt)))) {
      throw new SyncOperationError("INVALID_DELETIONS", 400);
    }
  }
  if (value.masteryRecords !== undefined && !Array.isArray(value.masteryRecords)) throw new SyncOperationError("INVALID_MASTERY", 400);
  if (value.learningSchemaVersion === 1 && value.masteryRecords === undefined) throw new SyncOperationError("INVALID_MASTERY", 400);
  const mastery = (value.masteryRecords ?? []) as unknown[];
  if (mastery.some((record) => !object(record) || typeof record.id !== "string" || !record.id ||
    !["learning", "reviewing", "mastered"].includes(String(record.level)) ||
    !Number.isSafeInteger(record.correctStreak) || Number(record.correctStreak) < 0 ||
    !Number.isSafeInteger(record.reviewCount) || Number(record.reviewCount) < 0 ||
    !timestamp(record.lastReviewedAt) || !timestamp(record.nextReviewAt) || !timestamp(record.updatedAt) ||
    (record.wrongAttemptIds !== undefined && (!Array.isArray(record.wrongAttemptIds) || record.wrongAttemptIds.some((id) => typeof id !== "string" || !id))))) {
    throw new SyncOperationError("INVALID_MASTERY", 400);
  }
  // Normalize legacy ids before applying deletions, so old progress keeps its
  // original observed attempts instead of attaching itself to a re-added word.
  const raw = normalizeWrongBook({ ...value, deletedRecords: [], deletedBatches: [] } as Partial<WrongBookSnapshot>, userId);
  const canonical = mergeWrongBooks(userId, raw);
  const byId: Record<string, MasteryRecord> = Object.create(null);
  for (const candidate of mastery as MasteryRecord[]) {
    const record: MasteryRecord = {
      id: candidate.id.toLowerCase(), level: candidate.level,
      correctStreak: candidate.correctStreak, reviewCount: candidate.reviewCount,
      lastReviewedAt: new Date(candidate.lastReviewedAt).toISOString(),
      nextReviewAt: new Date(candidate.nextReviewAt).toISOString(),
      updatedAt: new Date(candidate.updatedAt).toISOString(),
      wrongAttemptIds: candidate.wrongAttemptIds ? [...new Set(candidate.wrongAttemptIds)].sort() : undefined
    };
    byId[record.id] = byId[record.id] ? preferredMasteryRecord(byId[record.id], record) : record;
  }
  const reconciled = planMasteryReconciliation(canonical.records, byId, canonical.deletedRecords).masteryById;
  const attemptsById = new Map(canonical.records.map((record) => [record.id, record.wrongAttempts?.map((attempt) => attempt.id) ?? []]));
  const scoped = Object.values(reconciled).map((record) => ({
    ...record,
    wrongAttemptIds: record.wrongAttemptIds ?? [...(attemptsById.get(record.id) ?? [])].sort()
  }));
  const wrongbook = mergeWrongBooks(userId, normalizeWrongBook(value as Partial<WrongBookSnapshot>, userId));
  let notes: NotesSyncSnapshot | undefined;
  if (value.notes !== undefined) {
    try { notes = parseNotesHistory(value.notes, source); }
    catch (error) {
      if (error instanceof Error && error.message === "NOTES_TOO_LARGE") throw new SyncOperationError("SNAPSHOT_TOO_LARGE", 413);
      throw new SyncOperationError("INVALID_NOTES", 400);
    }
  }
  let english: EnglishHistory | undefined;
  if (value.english !== undefined) {
    try { english = parseEnglishHistory(value.english, source === "cloud"); }
    catch (e) {
      if (e instanceof Error && e.message === "ENGLISH_TOO_LARGE") throw new SyncOperationError("SNAPSHOT_TOO_LARGE", 413);
      throw new SyncOperationError("INVALID_ENGLISH", 400);
    }
  }
  return { ...wrongbook, learningSchemaVersion: 1, ...(english ? { english } : {}), masteryRecords: activeMastery(wrongbook, scoped), ...(notes ? { notes } : {}) };
}

function activeMastery(wrongbook: WrongBookSnapshot, records: MasteryRecord[]) {
  const active = new Map(wrongbook.records.map((record) => [record.id, new Set(record.wrongAttempts?.map((attempt) => attempt.id))]));
  return records.filter((record) => record.wrongAttemptIds?.some((id) => active.get(record.id)?.has(id)))
    .sort((left, right) => left.id.localeCompare(right.id));
}

export function mergeVocabSnapshots(userId: string, ...snapshots: VocabSyncSnapshot[]): VocabSyncSnapshot {
  const wrongbook = mergeWrongBooks(userId, ...snapshots);
  const mastery = new Map<string, MasteryRecord>();
  for (const snapshot of snapshots) {
    for (const record of activeMastery(wrongbook, snapshot.masteryRecords)) {
      const current = mastery.get(record.id);
      mastery.set(record.id, current ? preferredMasteryRecord(current, record) : record);
    }
  }
  const histories = snapshots.flatMap((snapshot) => snapshot.notes ? [snapshot.notes] : []);
  let notes = histories[0];
  if (histories.length > 1) {
    try { notes = mergeNotesHistory(histories); }
    catch (error) {
      if (error instanceof Error && error.message === "NOTES_TOO_LARGE") throw new SyncOperationError("SNAPSHOT_TOO_LARGE", 413);
      throw new SyncOperationError("NOTES_CONFLICT", 409);
    }
  }
  const practice = snapshots.flatMap(snapshot => snapshot.english ? [snapshot.english] : []);
  let english: EnglishHistory | undefined;
  if (practice.length) {
    try { english = mergeEnglishHistory(practice); }
    catch (e) {
      if (e instanceof Error && e.message === "ENGLISH_TOO_LARGE") throw new SyncOperationError("SNAPSHOT_TOO_LARGE", 413);
      throw new SyncOperationError("ENGLISH_CONFLICT", 409);
    }
  }
  return { ...wrongbook, learningSchemaVersion: 1, ...(notes ? { notes } : {}), ...(english ? { english } : {}), masteryRecords: [...mastery.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

export function overwriteVocabSnapshot(userId: string, incoming: VocabSyncSnapshot, cloud: VocabSyncSnapshot, includesMastery: boolean) {
  // The overwrite dialog authorizes vocabulary only, even for legacy clients.
  const result = { ...incoming, userId };
  if (cloud.english) result.english = cloud.english;
  else delete result.english;
  if (cloud.notes) result.notes = cloud.notes;
  else delete result.notes;
  if (!includesMastery) result.masteryRecords = activeMastery(incoming, cloud.masteryRecords);
  return result;
}
