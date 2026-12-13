import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";

const origin = "https://example.test";
const manifest = JSON.parse(await readFile(new URL("../assets/js/notes/manifest.json", import.meta.url), "utf8"));
const entry = manifest[0];
const rawPack = await readFile(new URL("../assets/js/notes/lunyu-12.json", import.meta.url), "utf8");

class TestRequest {
  constructor(input, init = {}) {
    this.url = new URL(typeof input === "string" ? input : input.url, origin).href;
    this.cache = init.cache;
    this.credentials = init.credentials;
  }
}

class MemoryCache {
  constructor() {
    this.entries = new Map();
    this.failPuts = false;
  }

  async match(request) {
    return this.entries.get(request.url)?.clone();
  }

  async put(request, response) {
    if (this.failPuts) throw new Error("cache write failed");
    this.entries.set(request.url, response.clone());
  }
}

const originalRequest = globalThis.Request;
const originalCaches = globalThis.caches;
const originalFetch = globalThis.fetch;
globalThis.Request = TestRequest;
const { cacheNotesPacks, loadAvailableNotesHistory, loadNotesPack, loadPracticePack, loadPracticePacks, readNotesCacheStates } = await import("./client-notes-data.ts");

let activeCache;

function configureFetch(body = rawPack, failure = false) {
  const requests = [];
  globalThis.fetch = async (request) => {
    requests.push(request);
    if (failure) throw new Error("offline");
    return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return requests;
}

function configureCache() {
  activeCache = new MemoryCache();
  globalThis.caches = { open: async () => activeCache };
  return activeCache;
}

function cacheKey(packEntry = entry) {
  return new URL(`/api/data/notes/${encodeURIComponent(packEntry.id)}?v=${packEntry.version}`, origin).href;
}

before(() => {
  configureCache();
});

after(() => {
  globalThis.Request = originalRequest;
  globalThis.caches = originalCaches;
  globalThis.fetch = originalFetch;
});

test("loads a valid pack and stores the validated raw response", async () => {
  const cache = configureCache();
  const requests = configureFetch();

  const pack = await loadNotesPack(entry);

  assert.equal(pack.id, entry.id);
  assert.equal(pack.questions.length, entry.questionCount);
  assert.equal(requests[0].cache, "no-store");
  assert.equal(await (await cache.match(new TestRequest(cacheKey()))).text(), rawPack);
  assert.deepEqual(await readNotesCacheStates([entry]), { [entry.id]: "cached" });
});

test("checking selected works is read-only and a failed start can retry the requested pack", async () => {
  const cache = configureCache();
  const requests = configureFetch("", true);
  const selected = manifest[1];
  const states = await readNotesCacheStates([entry, selected]);
  assert.equal(states[selected.id], "missing");
  assert.equal(requests.length, 0);
  assert.equal(cache.entries.size, 0);
  await assert.rejects(loadPracticePack(selected), /在线数据和离线缓存均不可用/);
  assert.equal(requests.length, 1);
  const raw = await readFile(new URL(`../assets/js/notes/${selected.id}.json`, import.meta.url), "utf8");
  const retry = configureFetch(raw);
  await loadPracticePack(selected);
  assert.deepEqual(retry.map((request) => request.url), [cacheKey(selected)]);
  assert.deepEqual([...cache.entries.keys()], [cacheKey(selected)]);
  await loadPracticePack(selected);
  assert.equal(retry.length, 1);
});

test("history uses verified versioned cache offline and shares a pack across rounds", async () => {
  const cache = configureCache();
  await cache.put(new TestRequest(cacheKey()), new Response(rawPack));
  const requests = configureFetch("", true);
  const [first, second] = await Promise.all([loadPracticePack(entry), loadPracticePack(entry)]);
  assert.equal(first, second);
  assert.equal(first.questions[0].packVersion, entry.version);
  assert.equal(requests.length, 0);
});

const readPackBytes = (item) => readFile(new URL(`../assets/js/notes/${item.id}.json`, import.meta.url));

test("download progress uses decoded bytes across unequal packs, ignoring cached texts and compressed headers", async () => {
  const cache = configureCache();
  const [one, two, offline] = manifest.slice(2, 5);
  const [left, right, cached] = await Promise.all([one, two, offline].map(readPackBytes));
  await cache.put(new TestRequest(cacheKey(offline)), new Response(cached));
  const streams = new Map();
  let ready;
  const opened = new Promise((resolve) => { ready = resolve; });
  globalThis.fetch = async (request) => new Response(new ReadableStream({
    start(controller) {
      streams.set(request.url, controller);
      if (streams.size === 2) ready();
    }
  }), { headers: { "Content-Length": "1", "Content-Encoding": "gzip" } });
  const values = [];
  const loading = loadPracticePacks([one, offline, two], (progress) => values.push(progress));
  await opened;
  assert.deepEqual([...streams.keys()].sort(), [cacheKey(one), cacheKey(two)].sort());
  const total = left.length + right.length;
  assert.deepEqual(values, [{ received: 0, total }]);
  const cut = left.findIndex((byte) => byte >= 0xc0) + 1;
  const a = streams.get(cacheKey(one));
  const b = streams.get(cacheKey(two));
  a.enqueue(left.subarray(0, cut));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(values.at(-1), { received: cut, total });
  b.enqueue(right);
  b.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(values.at(-1), { received: cut + right.length, total });
  a.enqueue(left.subarray(cut));
  a.close();
  assert.deepEqual((await loading).map((pack) => pack.id), [one.id, offline.id, two.id]);
  assert.deepEqual(values.at(-1), { received: total, total });
  const hit = [];
  await loadPracticePacks([two, offline], (progress) => hit.push(progress));
  assert.deepEqual(hit, []);
});

test("a truncated pack cannot complete the batch and retries only download missing bytes from uncached works", async () => {
  const cache = configureCache();
  const [one, two] = manifest.slice(5, 7);
  const [left, right] = await Promise.all([one, two].map(readPackBytes));
  globalThis.fetch = async (request) => new Response(request.url === cacheKey(one) ? left : right.subarray(0, 10));
  const values = [];
  await assert.rejects(loadPracticePacks([one, two], (progress) => values.push(progress)), /在线数据和离线缓存均不可用/);
  assert.deepEqual([...cache.entries.keys()], [cacheKey(one)]);
  assert.deepEqual(values.at(-1), { received: left.length + 10, total: left.length + right.length });
  const retry = configureFetch(right);
  const retried = [];
  await loadPracticePacks([one, two], (progress) => retried.push(progress));
  assert.deepEqual(retry.map((request) => request.url), [cacheKey(two)]);
  assert.deepEqual(retried.at(-1), { received: right.length, total: right.length });
});

test("history keeps available answers in a mixed round, retries missing packs and preserves unknown versions", async () => {
  const cache = configureCache();
  const [one, two] = manifest.slice(7, 9);
  const [left, right] = await Promise.all([one, two].map(readPackBytes));
  const keys = new Map([one, two].map((work) => [work.id + "@" + work.version, work]));
  const event = (bytes) => {
    const pack = JSON.parse(bytes);
    const q = pack.questions[0];
    return [q.id, pack.version, q.revision, "0123", 1, "forgotten"];
  };
  const future = event(left);
  future[1]++;
  future[2]++;
  const history = { version: 2, rounds: [{ id: "mixed", mode: "replay", events: [event(left), event(right), future] }] };
  const original = structuredClone(history);
  await cache.put(new TestRequest(cacheKey(one)), new Response(left));
  const offline = configureFetch("", true);
  const partial = await loadAvailableNotesHistory(history, keys);
  assert.equal(partial.attempts.length, 1);
  assert.equal(partial.attempts[0].question.workId, one.id);
  assert.deepEqual(partial.missing, [two.title]);
  assert.equal(partial.unavailable, 2);
  assert.equal(partial.needsUpdate, true);
  assert.deepEqual(offline.map((r) => r.url), [cacheKey(two)]);
  const retry = configureFetch(right);
  const restored = await loadAvailableNotesHistory(history, keys);
  assert.equal(restored.attempts.length, 2);
  assert.equal(restored.unavailable, 1);
  assert.deepEqual(restored.missing, []);
  assert.deepEqual(retry.map((r) => r.url), [cacheKey(two)]);
  assert.deepEqual(history, original);
  const unavailable = await loadAvailableNotesHistory(history, new Map());
  assert.equal(unavailable.unavailable, 3);
  assert.deepEqual(unavailable.attempts, []);
});

test("keeps an online pack usable when cache writing fails", async () => {
  const cache = configureCache();
  cache.failPuts = true;
  configureFetch();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message) => warnings.push(message);
  try {
    const pack = await loadNotesPack(entry);
    assert.equal(pack.id, entry.id);
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(warnings, ["NOTES_CACHE_WRITE_FAILED"]);
});

test("rejects an online pack whose raw text digest does not match", async () => {
  const cache = configureCache();
  configureFetch(`${rawPack}\n`);

  await assert.rejects(() => loadNotesPack(entry), /在线数据和离线缓存均不可用/);
  assert.equal(cache.entries.size, 0);
});

test("rejects an online pack whose manifest question count does not match", async () => {
  const cache = configureCache();
  configureFetch();
  const mismatchedEntry = { ...entry, questionCount: entry.questionCount + 1 };

  await assert.rejects(() => loadNotesPack(mismatchedEntry), /在线数据和离线缓存均不可用/);
  assert.equal(cache.entries.size, 0);
});

test("uses a validated cached pack after the network goes offline", async () => {
  configureCache();
  configureFetch();
  await loadNotesPack(entry);

  configureFetch(rawPack, true);
  const pack = await loadNotesPack(entry);

  assert.equal(pack.id, entry.id);
});

test("reports a cache miss when both the network and cache are unavailable", async () => {
  configureCache();
  configureFetch(rawPack, true);

  await assert.rejects(() => loadNotesPack(entry), /在线数据和离线缓存均不可用/);
  assert.deepEqual(await readNotesCacheStates([entry]), { [entry.id]: "missing" });
});

test("explicit caching reports network failure instead of treating an old cache as success", async () => {
  const cache = configureCache();
  await cache.put(new TestRequest(cacheKey()), new Response(rawPack));
  cache.failPuts = true;
  configureFetch(rawPack, true);

  assert.deepEqual(await cacheNotesPacks([entry]), { cached: 0, failed: 1 });
  assert.equal(await (await cache.match(new TestRequest(cacheKey()))).text(), rawPack);
});

test("marks a cached pack with an invalid digest as an error", async () => {
  const cache = configureCache();
  const wrongEntry = { ...entry, sha256: "0".repeat(64) };
  await cache.put(new TestRequest(cacheKey()), new Response(rawPack));

  assert.deepEqual(await readNotesCacheStates([wrongEntry]), { [entry.id]: "error" });
});
