"use client";

import { englishCount, englishHistory, mergeEnglishHistory, mergeLocalEnglish } from "./english-sync";
import { notesSyncEvent } from "./client-notes-progress";
import { mergeNotesHistory, mergeStoredNotes, notesCount, notesHistory } from "./notes-sync";
import { accountLearningOwner, confirmLearningUpload, hasPendingLearning, type LearningPartition } from "./learning-ownership";
import { getClientId } from "./client-wrongbook";
import { developerSyncSourceIdentity, readDeveloperSyncSource } from "./developer-sync-config";
import { isOnline } from "./offline-cache";
import { withLearningSyncLock, currentLearningOwner, initializeLearningStorage, observeAuthenticatedLearningUser, readLearningPartition, updateLearningPartition } from "./client-learning-storage";
import { saveVocabSnapshot } from "./vocab-sync-store";
import { mergeVocabSnapshots } from "./vocab-sync";
import type { UserSession } from "./types";
import { emptyWrongBook } from "./wrongbook";
import { parseVocabSnapshot, SyncOperationError, type VocabSyncSnapshot } from "./vocab-sync";
export { SyncOperationError } from "./vocab-sync";

export type SyncStatus = "signed-out" | "offline" | "ready" | "syncing" | "synced" | "error";
export type SyncSource = "local" | "account" | "custom";
export type SyncUnavailableReason = "browser-offline" | "server-unavailable" | "source-unavailable" | "session-expired";
export type WrongBookSyncSummary = {
  status: SyncStatus;
  source: SyncSource;
  unavailableReason?: SyncUnavailableReason;
  user: UserSession | null;
  localCount: number;
  localEnglishCount?: number;
  cloudEnglishCount?: number;
  localNotesCount?: number;
  cloudNotesCount?: number;
  cloudCount?: number;
  localMasteryCount?: number;
  cloudMasteryCount?: number;
  cloudVersion?: string;
};

function loadDeveloperSyncSource() { return import("./developer-sync-source"); }

let requestController = new AbortController();
export function cancelSyncRequests() { requestController.abort(); requestController = new AbortController(); }
async function syncFetch(url: string, init?: RequestInit) {
  let response: Response;
  try { response = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.any([AbortSignal.timeout(30000), requestController.signal]) }); }
  catch { throw new SyncOperationError("NETWORK_ERROR", 503); }
  if (!response.ok) {
    if (response.status === 401) expireSyncSession();
    const codes: Record<number, string> = { 401: "UNAUTHORIZED", 400: "INVALID_SNAPSHOT", 409: "SYNC_CONFLICT", 413: "SNAPSHOT_TOO_LARGE", 503: "CLOUD_UNAVAILABLE" };
    let code = codes[response.status] ?? "SERVER_ERROR";
    try {
      const data: unknown = await response.json();
      const allowed = ["BACKUP_FAILED", "INVALID_JSON", "INVALID_MASTERY", "INVALID_DELETIONS", "INVALID_WRONGBOOK", "INVALID_NOTES", "NOTES_CONFLICT", "INVALID_ENGLISH", "ENGLISH_CONFLICT", "UNSUPPORTED_VERSION", "TARGET_CHANGED"];
      if (data && typeof data === "object" && "error" in data && typeof data.error === "string" && allowed.includes(data.error)) code = data.error;
    } catch { /* HTTP status is sufficient when the server has no JSON error. */ }
    throw new SyncOperationError(code, response.status);
  }
  return response;
}

async function readUser(): Promise<UserSession | null> {
  const data: unknown = await (await syncFetch("/api/me")).json();
  if (!data || typeof data !== "object" || !("authenticated" in data) || !("user" in data)) throw new SyncOperationError("INVALID_RESPONSE");
  if (data.authenticated === false) return null;
  if (!data.user || typeof data.user !== "object" || !("id" in data.user) || typeof data.user.id !== "string") throw new SyncOperationError("INVALID_RESPONSE");
  return data.user as UserSession;
}

function localSnapshot(partition: LearningPartition, includeHistory = false) {
  return parseVocabSnapshot({
    ...partition.wrongbook, clientId: getClientId(), masteryRecords: partition.masteryRecords,
    english: includeHistory && (englishCount(partition.english) || partition.english?.deleted?.length) ? englishHistory(partition.english) : undefined,
    notes: includeHistory && partition.noteRounds?.rounds.length ? notesHistory(partition.noteRounds) : undefined
  }, "local");
}

async function applySyncedLearning(snapshot: VocabSyncSnapshot, owner: string, mode: "pull" | "merge" | "overwrite", accountSync: boolean, includeHistory: boolean, sentVersion: number, sentNotesVersion?: number, cloudVersion?: string) {
  const accountUpload = accountSync && mode !== "pull";
  const history = includeHistory && snapshot.notes ? snapshot.notes : null;
  const vocab = { ...snapshot };
  delete vocab.notes;
  delete vocab.english;
  try {
    await updateLearningPartition(owner, (partition) => {
      const sync = accountUpload && partition.sync
        ? confirmLearningUpload(partition.sync, sentVersion, sentNotesVersion, cloudVersion)
        : partition.sync;
      if (mode === "overwrite") return { partition: { ...partition, sync, uploaded: accountUpload ? vocab : partition.uploaded }, result: undefined };
      const local = parseVocabSnapshot({ ...partition.wrongbook, masteryRecords: partition.masteryRecords }, "local");
      const merged = mergeVocabSnapshots("local", local, vocab);
      const noteRounds = history ? mergeStoredNotes(partition.noteRounds, history) : partition.noteRounds;
      const english = includeHistory && snapshot.english
        ? mergeLocalEnglish(partition.english, snapshot.english) : partition.english;
      return { partition: { ...partition, english, noteRounds, wrongbook: merged,
        masteryRecords: [...merged.masteryRecords, ...partition.masteryRecords.filter((record) => !local.masteryRecords.some((entry) => entry.id === record.id) && !merged.records.some((entry) => entry.id === record.id))],
        sync, uploaded: accountUpload ? vocab : partition.uploaded }, result: undefined };
    }, accountSync);
    if (history) window.dispatchEvent(new Event(notesSyncEvent));
  } catch (e) {
    if (e instanceof Error && e.message === "ENGLISH_CONFLICT") throw new SyncOperationError("ENGLISH_CONFLICT", 409);
    throw new SyncOperationError("LOCAL_APPLY_FAILED");
  }
}

async function loadWrongBookSyncSummary(): Promise<WrongBookSyncSummary> {
  let authenticatedUser: UserSession | null | undefined;
  if (isOnline()) {
    try { authenticatedUser = await readUser(); }
    catch (error) { authenticatedUser = error instanceof SyncOperationError && error.code === "UNAUTHORIZED" ? null : undefined; }
    if (authenticatedUser) await observeAuthenticatedLearningUser(authenticatedUser.id);
  }
  await initializeLearningStorage();
  const partition = await readLearningPartition();
  const local = localSnapshot(partition);
  const developerSource = readDeveloperSyncSource();
  const base = { localEnglishCount: englishCount(partition.english), localNotesCount: notesCount(partition.noteRounds), localCount: local.records.length, localMasteryCount: local.masteryRecords.length, user: authenticatedUser ?? (!isOnline() ? cachedSyncSummary()?.user ?? null : null) };
  if (!isOnline()) return { ...base, status: "offline", source: developerSource ? "custom" : "local", unavailableReason: "browser-offline" };
  if (developerSource) {
    try {
      const { developerVocabStore } = await loadDeveloperSyncSource();
      const stored = await developerVocabStore(developerSource).read();
      const cloud = parseVocabSnapshot(stored.value ?? emptyWrongBook(developerSource.profileId), developerSource.profileId);
      return { ...base, status: "ready", source: "custom", cloudEnglishCount: englishCount(cloud.english), cloudNotesCount: notesCount(cloud.notes), cloudCount: cloud.records.length, cloudMasteryCount: cloud.masteryRecords.length, cloudVersion: stored.etag ?? "missing" };
    } catch { return { ...base, status: "error", source: "custom", unavailableReason: "source-unavailable" }; }
  }
  let user: UserSession | null;
  try { user = authenticatedUser === undefined ? await readUser() : authenticatedUser; }
  catch { return { ...base, status: "error", source: "account", unavailableReason: "server-unavailable" }; }
  if (!user) return { ...base, status: "signed-out", source: "local" };
  try {
    const response = await syncFetch("/api/wrongbook", { headers: { "X-Sync-User": user.id } });
    const cloudVersion = response.headers.get("X-Sync-Version");
    if (!cloudVersion) throw new SyncOperationError("INVALID_RESPONSE");
    const cloud = parseVocabSnapshot(await response.json(), user.id);
    return { ...base, user, status: "ready", source: "account", cloudEnglishCount: englishCount(cloud.english), cloudNotesCount: notesCount(cloud.notes), cloudCount: cloud.records.length, cloudMasteryCount: cloud.masteryRecords.length, cloudVersion };
  } catch (error) {
    if (error instanceof SyncOperationError && error.code === "UNAUTHORIZED") return { ...base, user: null, status: "signed-out", source: "local", unavailableReason: "session-expired" };
    return { ...base, user, status: "error", source: "account", unavailableReason: "source-unavailable" };
  }
}

async function runSync(mode: "pull" | "merge" | "overwrite", expectedTarget?: string, expectedVersion?: string, includeHistory = false) {
  if (!isOnline()) throw new SyncOperationError("OFFLINE");
  const source = readDeveloperSyncSource();
  const owner = currentLearningOwner();
  let snapshot: VocabSyncSnapshot;
  let sentVersion = 0;
  let sentNotesVersion: number | undefined;
  let cloudVersion: string | undefined;
  try {
    if (source) {
      if (expectedTarget && developerSyncSourceIdentity(source) !== expectedTarget) throw new SyncOperationError("TARGET_CHANGED", 409);
      const { developerVocabStore } = await loadDeveloperSyncSource();
      const store = developerVocabStore(source);
      if (mode === "pull") {
        const stored = await store.read();
        cloudVersion = stored.etag ?? "missing";
        snapshot = parseVocabSnapshot(stored.value ?? emptyWrongBook(source.profileId), source.profileId);
      } else {
        const expected = mode === "overwrite" ? expectedVersion === "missing" ? null : expectedVersion ?? (await developerVocabStore(source).read()).etag : undefined;
        snapshot = await saveVocabSnapshot(store, source.profileId, localSnapshot(await readLearningPartition(owner), includeHistory), mode, expected);
        cloudVersion = store.getVersion?.() ?? "missing";
      }
    } else {
      const user = await readUser();
      if (!user) throw new SyncOperationError("UNAUTHORIZED", 401);
      if (expectedTarget && `account:${user.id}` !== expectedTarget) throw new SyncOperationError("TARGET_CHANGED", 409);
      if (await observeAuthenticatedLearningUser(user.id) || owner !== accountLearningOwner(user.id)) {
        throw new SyncOperationError("TARGET_CHANGED", 409);
      }
      if (mode === "pull") {
        const response = await syncFetch("/api/wrongbook", { headers: { "X-Sync-User": user.id } });
        cloudVersion = response.headers.get("X-Sync-Version") ?? undefined;
        snapshot = parseVocabSnapshot(await response.json(), user.id);
      } else {
        const version = mode === "overwrite" ? expectedVersion ?? (await syncFetch("/api/wrongbook", { headers: { "X-Sync-User": user.id } })).headers.get("X-Sync-Version") : null;
        if (mode === "overwrite" && !version) throw new SyncOperationError("INVALID_RESPONSE");
        const partition = await readLearningPartition(owner);
        sentVersion = partition.sync?.localVersion ?? 0;
        if (includeHistory) sentNotesVersion = partition.sync?.notesVersion ?? 0;
        const outgoing = localSnapshot(partition, includeHistory);
        const response = await syncFetch(mode === "merge" ? "/api/wrongbook/merge" : "/api/wrongbook", {
          method: mode === "merge" ? "POST" : "PUT",
          headers: { "Content-Type": "application/json", "X-Sync-User": user.id, ...(version ? { "X-Sync-Version": version } : {}) },
          body: JSON.stringify(outgoing)
        });
        cloudVersion = response.headers.get("X-Sync-Version") ?? undefined;
        snapshot = parseVocabSnapshot(await response.json(), user.id);
        if (outgoing.english && (!snapshot.english ||
            JSON.stringify(mergeEnglishHistory([snapshot.english, outgoing.english])) !== JSON.stringify(snapshot.english))) {
          throw new SyncOperationError("INVALID_ENGLISH", 409);
        }
        if (outgoing.notes && (!snapshot.notes || notesCount(mergeNotesHistory([snapshot.notes, outgoing.notes])) !== notesCount(snapshot.notes))) {
          throw new SyncOperationError("INVALID_NOTES", 409);
        }
      }
    }
  } catch (error) {
    if (error instanceof SyncOperationError) throw error;
    throw new SyncOperationError(source ? "SOURCE_UNAVAILABLE" : "INVALID_RESPONSE", 503);
  }
  const activeSource = readDeveloperSyncSource();
  if (source ? !activeSource || developerSyncSourceIdentity(source) !== developerSyncSourceIdentity(activeSource) : activeSource) {
    throw new SyncOperationError("TARGET_CHANGED", 409);
  }
  await applySyncedLearning(snapshot, owner, mode, !source, includeHistory, sentVersion, sentNotesVersion, cloudVersion);
  const prior = summaryCache;
  const local = await readLearningPartition(owner);
  if (prior) {
    summaryCache = { ...prior, at: Date.now(), value: { ...prior.value, status: "ready", localEnglishCount: englishCount(local.english), cloudEnglishCount: englishCount(snapshot.english), localNotesCount: notesCount(local.noteRounds), cloudNotesCount: notesCount(snapshot.notes), localCount: local.wrongbook.records.length, localMasteryCount: local.masteryRecords.length, cloudCount: snapshot.records.length, cloudMasteryCount: snapshot.masteryRecords.length, cloudVersion } };
    summaryListeners.forEach((listener) => listener());
  }
  return snapshot;
}

let manualSyncCount = 0;
async function manualSync(mode: "pull" | "merge" | "overwrite", target?: string, version?: string, includeHistory = false) {
  manualSyncCount++;
  window.dispatchEvent(new CustomEvent("henguren-v3-sync-activity", { detail: true }));
  try { return await withLearningSyncLock(() => runSync(mode, target, version, includeHistory)); }
  finally { manualSyncCount--; window.dispatchEvent(new CustomEvent("henguren-v3-sync-activity", { detail: manualSyncCount > 0 })); }
}
export function syncLearningHistory(mode: "pull" | "merge", target: string) {
  return manualSync(mode, target, undefined, true);
}
export function pullAndMergeWrongBook() { return manualSync("pull"); }
export function overwriteCloudWrongBook(expectedTarget?: string, expectedVersion?: string) { return manualSync("overwrite", expectedTarget, expectedVersion); }
export function mergeUploadWrongBook() { return manualSync("merge"); }

let summaryCache: { value: WrongBookSyncSummary; at: number; identity: string } | undefined;
let summaryRequest: Promise<WrongBookSyncSummary> | undefined;
let summaryRequestIdentity: string | undefined;
let summaryRevision = 0;
const summaryListeners = new Set<() => void>();
export function subscribeSyncSummary(listener: () => void) { summaryListeners.add(listener); return () => { summaryListeners.delete(listener); }; }
function expireSyncSession() {
  if (!summaryCache) return;
  summaryCache = { ...summaryCache, at: Date.now(), value: { ...summaryCache.value, user: null, status: "signed-out", source: "local", unavailableReason: "session-expired", cloudEnglishCount: undefined, cloudNotesCount: undefined, cloudCount: undefined, cloudMasteryCount: undefined, cloudVersion: undefined } };
  summaryListeners.forEach((listener) => listener());
}
export function cachedSyncSummary() { return summaryCache?.value ?? null; }
export function invalidateSyncSummary() { summaryCache = undefined; summaryRevision++; }
function syncSummaryIdentity() {
  const source = readDeveloperSyncSource();
  return currentLearningOwner() + ":" + (source ? developerSyncSourceIdentity(source) : "account") + ":" + isOnline() + ":" + summaryRevision;
}
export function readWrongBookSyncSummary(options: { force?: boolean } = {}): Promise<WrongBookSyncSummary> {
  const identity = syncSummaryIdentity();
  if (summaryRequest) {
    const requestIdentity = summaryRequestIdentity;
    return summaryRequest.then((value) => requestIdentity === syncSummaryIdentity() ? value : readWrongBookSyncSummary(options));
  }
  if (!options.force && summaryCache?.identity === identity && Date.now() - summaryCache.at < 60000) return Promise.resolve(summaryCache.value);
  summaryRequestIdentity = identity;
  summaryRequest = loadWrongBookSyncSummary().then((value) => {
    if (identity === syncSummaryIdentity()) {
      summaryCache = { value, at: Date.now(), identity };
      summaryListeners.forEach((listener) => listener());
    }
    return value;
  }).finally(() => { summaryRequest = undefined; summaryRequestIdentity = undefined; });
  return summaryRequest.then((value) => identity === syncSummaryIdentity() ? value : readWrongBookSyncSummary(options));
}
export async function automaticLearningSync(options: { force?: boolean } = {}) {
  return withLearningSyncLock(async () => {
    const owner = currentLearningOwner();
    const partition = await readLearningPartition(owner);
    if (!partition.sync?.enabled || readDeveloperSyncSource() || owner === "guest" || !isOnline()) return;
    if (hasPendingLearning(partition.sync)) {
      await runSync("merge", "account:" + JSON.parse(owner.slice("account:".length)), undefined, true);
      return;
    }
    if (partition.sync.lastCheckAt && Date.now() - partition.sync.lastCheckAt < (options.force ? 60000 : 300000)) return;
    const user = await readUser();
    if (!user) throw new SyncOperationError("UNAUTHORIZED", 401);
    if (owner !== "account:" + JSON.stringify(user.id)) { await observeAuthenticatedLearningUser(user.id); throw new SyncOperationError("TARGET_CHANGED", 409); }
    const response = await syncFetch("/api/wrongbook?versionOnly=1", { headers: { "X-Sync-User": user.id } });
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("version" in body) || typeof body.version !== "string") throw new SyncOperationError("INVALID_RESPONSE");
    const version = body.version;
    if (version !== partition.sync.lastCloudVersion) {
      // Automatic sync is an opted-in merge: local-only content must converge
      // back to the cloud even when another device replaced its snapshot.
      await runSync("merge", "account:" + user.id, undefined, true);
      return; // runSync records the version actually confirmed by the upload.
    }
    await updateLearningPartition(owner, (latest) => ({ partition: { ...latest, sync: { ...latest.sync!, lastCloudVersion: version, lastCheckAt: Date.now(), lastSuccessAt: new Date().toISOString() } }, result: undefined }), true);
  });
}
