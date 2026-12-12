"use client";

import { notesPackKey, unpackNotesHistory, type NotesSyncSnapshot } from "./notes-sync.ts";
import type { NotesManifestEntry, NotesPack, NotesQuestion } from "./notes-types";
import { hasNotesChoices, parseNotesPack } from "./notes-quiz.ts";

export type NotesCacheState = "cached" | "missing" | "error" | "unsupported";

const cacheName = "henguren-v3-offline-v2-data";

function notesUrl(entry: NotesManifestEntry) {
  return `/api/data/notes/${encodeURIComponent(entry.id)}?v=${encodeURIComponent(String(entry.version))}`;
}

function cacheRequest(entry: NotesManifestEntry) {
  return new Request(notesUrl(entry), { credentials: "same-origin" });
}

async function sha256Hex(value: string) {
  if (typeof crypto === "undefined" || !crypto.subtle || typeof TextEncoder === "undefined") {
    throw new Error("当前浏览器不支持课下注释完整性校验。");
  }

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function validateNotesRaw(entry: NotesManifestEntry, raw: string): Promise<NotesPack> {
  const digest = await sha256Hex(raw);
  if (digest.toLowerCase() !== entry.sha256.toLowerCase()) {
    throw new Error(`课下注释“${entry.title}”校验失败：数据摘要不匹配。`);
  }

  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`课下注释“${entry.title}”校验失败：数据格式无效。`);
  }

  const pack = parseNotesPack(value);
  const metadataMatches =
    pack.id === entry.id &&
    pack.version === entry.version &&
    pack.bookId === entry.bookId &&
    pack.book === entry.book &&
    pack.title === entry.title &&
    pack.questions.length === entry.questionCount &&
    pack.questions.filter(hasNotesChoices).length === (entry.choiceCount ?? entry.questionCount);
  if (!metadataMatches) {
    throw new Error(`课下注释“${entry.title}”校验失败：版本或篇目信息不匹配。`);
  }
  return pack;
}

async function readAndValidateCachedPack(cache: Cache, entry: NotesManifestEntry) {
  const response = await cache.match(cacheRequest(entry));
  if (!response) return undefined;
  return validateNotesRaw(entry, await response.text());
}

export type NotesDownloadProgress = { received: number; total: number };
export type NotesProgressListener = (progress: NotesDownloadProgress) => void;

function trackDownload(entries: NotesManifestEntry[], notify?: NotesProgressListener) {
  if (!notify || !entries.length) return;
  // Fetch yields decompressed bytes. Content-Length can refer to compressed
  // bytes or be absent, so use the exact UTF-8 sizes of the published files.
  const total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  let received = 0;
  notify({ received, total });
  return (bytes: number) => {
    received += bytes;
    notify({ received, total });
  };
}

async function readPackText(response: Response, entry: NotesManifestEntry, onBytes?: (bytes: number) => void) {
  if (!onBytes || !response.body) return response.text();
  const reader = response.body.getReader();
  const data = new Uint8Array(entry.bytes);
  let offset = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > data.length) {
        await reader.cancel();
        throw new Error("NOTES_PACK_SIZE_MISMATCH");
      }
      data.set(value, offset);
      offset += value.byteLength;
      onBytes(value.byteLength);
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== data.length) throw new Error("NOTES_PACK_SIZE_MISMATCH");
  return new TextDecoder("utf-8", { fatal: true }).decode(data);
}

async function fetchAndValidatePack(entry: NotesManifestEntry, onBytes?: (bytes: number) => void) {
  const response = await fetch(new Request(notesUrl(entry), { cache: "no-store", credentials: "same-origin" }));
  if (!response.ok) {
    throw new Error(`课下注释“${entry.title}”加载失败：服务器返回 ${response.status}。`);
  }
  const raw = await readPackText(response, entry, onBytes);
  return { pack: await validateNotesRaw(entry, raw), raw };
}

async function putValidatedPack(cache: Cache, entry: NotesManifestEntry, raw: string) {
  await cache.put(cacheRequest(entry), new Response(raw, { headers: { "Content-Type": "application/json; charset=utf-8" } }));
}

export async function loadNotesPack(entry: NotesManifestEntry, onBytes?: (bytes: number) => void): Promise<NotesPack> {
  let networkFailure: unknown;
  try {
    const { pack, raw } = await fetchAndValidatePack(entry, onBytes);
    if (typeof caches !== "undefined") {
      try {
        const cache = await caches.open(cacheName);
        // Store the exact validated UTF-8 text so its manifest digest remains stable.
        await putValidatedPack(cache, entry, raw);
      } catch {
        // An unavailable cache must not make an otherwise valid online pack unusable.
        console.warn("NOTES_CACHE_WRITE_FAILED");
      }
    }
    return pack;
  } catch (error) {
    networkFailure = error;
  }

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(cacheName);
      const cachedPack = await readAndValidateCachedPack(cache, entry);
      if (cachedPack) return cachedPack;
    } catch (cacheFailure) {
      throw new Error(`课下注释“${entry.title}”加载失败：在线数据和离线缓存均不可用。`, {
        cause: cacheFailure ?? networkFailure
      });
    }
  }

  throw new Error(`课下注释“${entry.title}”加载失败：在线数据和离线缓存均不可用。`, { cause: networkFailure });
}

// Versioned, validated public content can be reused across rounds and accounts.
const loaded = new Map<string, Promise<NotesPack>>();

async function reusePack(entry: NotesManifestEntry) {
  const hit = loaded.get(entry.sha256);
  if (hit) return hit;
  if (typeof caches === "undefined") return;
  try {
    const cached = await readAndValidateCachedPack(await caches.open(cacheName), entry);
    if (cached && !loaded.has(entry.sha256)) loaded.set(entry.sha256, Promise.resolve(cached));
  } catch {
    // Repair invalid cached bytes from a freshly verified response.
    console.warn("NOTES_CACHE_READ_FAILED");
  }
  return loaded.get(entry.sha256);
}

export async function loadPracticePacks(entries: NotesManifestEntry[], notify?: NotesProgressListener): Promise<NotesPack[]> {
  // Resolve all cache hits before fixing the denominator for this batch.
  const unique = [...new Map(entries.map((entry) => [entry.sha256, entry])).values()];
  await Promise.all(unique.map(reusePack));
  const missing = unique.filter((entry) => !loaded.has(entry.sha256));
  const onBytes = trackDownload(missing, notify);
  for (const entry of missing) {
    const request = loadNotesPack(entry, onBytes).catch((error) => {
      loaded.delete(entry.sha256);
      throw error;
    });
    loaded.set(entry.sha256, request);
  }

  // Let successful siblings finish caching before the user can retry.
  const results = await Promise.allSettled(entries.map((entry) => loaded.get(entry.sha256)));
  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    if (!result.value) throw new Error("NOTES_PACK_UNAVAILABLE");
    return result.value;
  });
}

export async function loadPracticePack(entry: NotesManifestEntry) {
  return (await loadPracticePacks([entry]))[0];
}

/** Partial history is a display projection only. Never persist this subset. */
export async function loadAvailableNotesHistory(history: NotesSyncSnapshot, manifest: ReadonlyMap<string, NotesManifestEntry>) {
  const keys = new Set<string>();
  for (const round of history.rounds) {
    for (const [id, version] of round.events) keys.add(notesPackKey(id, version));
  }
  const questions = new Map<string, Map<string, NotesQuestion>>();
  const missing = new Set<string>();
  let needsUpdate = false;
  await Promise.all(Array.from(keys, async (key) => {
    const entry = manifest.get(key);
    if (!entry) {
      needsUpdate = true;
      return;
    }
    try {
      const pack = await loadPracticePack(entry);
      questions.set(key, new Map(pack.questions.map((q) => [q.id, q])));
    } catch {
      // A failed fetch, corrupt cache or missing archive affects only this pack.
      missing.add(entry.title);
    }
  }));
  let unavailable = 0;
  const rounds = history.rounds.map((round) => ({
    ...round,
    events: round.events.filter(([id, version, revision]) => {
      const q = questions.get(notesPackKey(id, version))?.get(id);
      if (q && q.revision === revision) return true;
      unavailable++;
      return false;
    })
  }));
  const { attempts } = unpackNotesHistory({ version: 2, rounds }, (id, version) =>
    questions.get(notesPackKey(id, version))?.get(id));
  return { attempts, unavailable, missing: Array.from(missing).sort(), needsUpdate };
}

export async function cacheNotesPacks(entries: NotesManifestEntry[], notify?: NotesProgressListener) {
  if (entries.length === 0) return { cached: 0, failed: 0 };
  if (typeof caches === "undefined") return { cached: 0, failed: entries.length };

  let cache: Cache;
  try {
    cache = await caches.open(cacheName);
  } catch {
    return { cached: 0, failed: entries.length };
  }

  const onBytes = trackDownload(entries, notify);
  const results = await Promise.all(
    entries.map(async (entry) => {
      try {
        const { raw } = await fetchAndValidatePack(entry, onBytes);
        // fetchAndValidatePack has already validated this exact response body.
        await putValidatedPack(cache, entry, raw);
        return true;
      } catch {
        return false;
      }
    })
  );

  return {
    cached: results.filter(Boolean).length,
    failed: results.filter((result) => !result).length
  };
}

export async function readNotesCacheStates(entries: NotesManifestEntry[]): Promise<Record<string, NotesCacheState>> {
  const states: Record<string, NotesCacheState> = {};
  if (typeof caches === "undefined") {
    entries.forEach((entry) => {
      states[entry.id] = "unsupported";
    });
    return states;
  }

  let cache: Cache;
  try {
    cache = await caches.open(cacheName);
  } catch {
    entries.forEach((entry) => {
      states[entry.id] = "error";
    });
    return states;
  }

  await Promise.all(
    entries.map(async (entry) => {
      try {
        const cached = await readAndValidateCachedPack(cache, entry);
        states[entry.id] = cached ? "cached" : "missing";
      } catch {
        states[entry.id] = "error";
      }
    })
  );
  return states;
}
