"use client";

import catalog from "../assets/js/english/manifest.json" with { type: "json" };
import { packVersions, type QuestionRef, type PackMeta, type Round, type Question } from "./english-quiz.ts";

export type Progress = { received: number; total: number };
const cacheName = "henguren-v3-offline-v2-data";
const url = (entry: PackMeta) => `/api/data/english/${entry.id}?v=${entry.version}`;

function isQuestion(value: unknown): value is Question {
  return !!value && typeof value === "object" &&
    "id" in value && typeof value.id === "string" &&
    "prompt" in value && typeof value.prompt === "string" &&
    "answer" in value && typeof value.answer === "string" &&
    "revision" in value && Number.isSafeInteger(value.revision) &&
    "modes" in value && Array.isArray(value.modes) && value.modes.length > 0;
}

async function decode(entry: PackMeta, bytes: ArrayBuffer) {
  if (entry.bytes !== bytes.byteLength) throw new Error("ENGLISH_SIZE");
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  if (entry.sha256 !== hex) throw new Error("ENGLISH_HASH");
  const raw: unknown = JSON.parse(new TextDecoder("utf-8",{ fatal:true }).decode(bytes));
  if (!raw || typeof raw !== "object" || !("schema" in raw) || raw.schema !== 1 ||
      !("id" in raw) || raw.id !== entry.id || !("version" in raw) || raw.version !== entry.version ||
      !("items" in raw) || !Array.isArray(raw.items)) throw new Error("ENGLISH_SCHEMA");
  // Only the hash-pinned, gradable subset of this pack is exposed to the practice screen.
  return new Map(raw.items.filter(isQuestion).map(q => [q.id,q]));
}

async function cached(entry: PackMeta) {
  if (typeof caches === "undefined") return;
  try {
    const hit = await (await caches.open(cacheName)).match(url(entry));
    if (hit) return await decode(entry, await hit.arrayBuffer());
  } catch {
    console.warn("ENGLISH_CACHE_MISS");
  }
}

async function download(entry: PackMeta, progress: (n: number) => void) {
  const response = await fetch(url(entry), { cache: "no-store" });
  if (!response.ok || !response.body) throw new Error("ENGLISH_DOWNLOAD");
  const bytes = new Uint8Array(entry.bytes);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.byteLength + offset > bytes.length) {
        await reader.cancel();
        throw new Error("ENGLISH_SIZE");
      }
      bytes.set(value,offset);
      offset += value.byteLength;
      progress(value.byteLength);
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== entry.bytes) throw new Error("ENGLISH_SIZE");
  const pack = await decode(entry,bytes.buffer);
  if (typeof caches !== "undefined") {
    try {
      await (await caches.open(cacheName)).put(url(entry), new Response(bytes));
    } catch {
      console.warn("ENGLISH_CACHE_WRITE_FAILED");
    }
  }
  return pack;
}

export function loadRound(round: Round, notify: (progress: Progress) => void) {
  return loadQuestions(round.refs.map(ref => ({ref,mode:round.mode})),notify);
}

export async function loadQuestions(items: {mode: Round["mode"]; ref: QuestionRef}[], notify: (progress: Progress) => void) {
  const required = new Map<string, PackMeta>();
  const keys = items.map(({ref}) => {
    const key = ref.id.split("-")[0] + "@" + ref.version;
    if (!required.has(key)) {
      const meta = packVersions.find(e => e.id + "@" + e.version === key);
      if (!meta) throw new Error("ENGLISH_VERSION");
      required.set(key, meta);
    }
    return key;
  });
  const packs = new Map<string, Map<string, Question>>();
  const missing: [string,PackMeta][] = [];
  for (const [key,entry] of required) {
    const pack = await cached(entry);
    if (pack) packs.set(key,pack);
    else missing.push([key,entry]);
  }
  const total = missing.reduce((sum,[,e]) => sum+e.bytes,0);
  let received = 0;
  if (total) notify({ received, total });
  for (const [key,entry] of missing) {
    packs.set(key,await download(entry,n => {
      received += n;
      notify({ received, total });
    }));
  }
  return items.map(({ref,mode}, i) => {
    const q = packs.get(keys[i])?.get(ref.id);
    if (!q || q.revision !== ref.revision || !q.modes.includes(mode)) throw new Error("ENGLISH_VERSION");
    return q;
  });
}
export const currentPacks = catalog.packs;

export async function cacheEnglishPacks() {
  let saved = 0;
  for (const entry of currentPacks) {
    try {
      if (!await cached(entry)) await download(entry, () => {});
      if (await cached(entry)) saved++;
    } catch {
      // A missing pack must not block caching the remaining subjects.
      console.warn("ENGLISH_OFFLINE_PACK_FAILED", entry.id);
    }
  }
  return { cached:saved, failed:currentPacks.length - saved };
}

export function referenceKey(ref: QuestionRef) {
  return ref.id + "@" + ref.version + ":" + ref.revision;
}

export async function loadEnglishHistory(rounds: Round[]) {
  const requests = new Map<string, QuestionRef[]>();
  for (const round of rounds) {
    for (const ref of round.refs.slice(0,round.responses.length)) {
      const key = ref.id.split("-")[0] + "@" + ref.version;
      const existing = requests.get(key);
      if (existing) existing.push(ref);
      else requests.set(key,[ref]);
    }
  }
  const questions = new Map<string,Question>();
  const results = await Promise.allSettled([...requests].map(async ([key,refs]) => {
    const entry = packVersions.find(e => e.id + "@" + e.version === key);
    if (!entry) throw new Error("ENGLISH_VERSION");
    const pack = await cached(entry) ?? await download(entry, () => {});
    for (const ref of refs) {
      const q = pack.get(ref.id);
      if (q?.revision === ref.revision) questions.set(referenceKey(ref),q);
    }
  }));
  return { questions, failed:results.filter(r => r.status === "rejected").length };
}
