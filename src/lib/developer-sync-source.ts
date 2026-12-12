"use client";

import "client-only";

import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { ToolboxSettings, WrongBookSnapshot } from "./types";
import { saveVocabSnapshot, type VocabSnapshotStore } from "./vocab-sync-store";
import type { VocabSyncSnapshot } from "./vocab-sync";
import {
  developerSettingsKey,
  developerWrongBookBackupKey,
  developerWrongBookKey,
  isDeveloperSyncSourceReady,
  type DeveloperSyncSource
} from "./developer-sync-config";

function createClient(source: DeveloperSyncSource) {
  return new S3Client({
    region: "auto",
    endpoint: `https://${source.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: source.accessKeyId,
      secretAccessKey: source.secretAccessKey
    }
  });
}

export async function readDeveloperJson<T>(source: DeveloperSyncSource, key: string): Promise<T | null> {
  return (await readVersionedDeveloperJson<T>(source, key)).value;
}

export async function readVersionedDeveloperJson<T>(source: DeveloperSyncSource, key: string): Promise<{ value: T | null; etag: string | null }> {
  try {
    const response = await createClient(source).send(new GetObjectCommand({ Bucket: source.bucketName, Key: key }));
    const body = await response.Body?.transformToString();
    if (!body || !response.ETag) throw new Error("R2_INVALID_OBJECT");
    return { value: JSON.parse(body) as T, etag: response.ETag };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "NoSuchKey" || name === "NotFound") return { value: null, etag: null };
    throw error;
  }
}

export async function writeDeveloperJson(source: DeveloperSyncSource, key: string, value: unknown, expectedVersion?: string | null) {
  const response = await createClient(source).send(
    new PutObjectCommand({
      Bucket: source.bucketName,
      Key: key,
      Body: JSON.stringify(value, null, 2),
      ContentType: "application/json; charset=utf-8",
      ...(expectedVersion === undefined ? {} : expectedVersion === null ? { IfNoneMatch: "*" } : { IfMatch: expectedVersion })
    })
  );
  return response.ETag ?? null;
}

export async function readDeveloperWrongBook(source: DeveloperSyncSource) {
  return readDeveloperJson<WrongBookSnapshot>(source, developerWrongBookKey(source));
}

export async function writeDeveloperWrongBook(source: DeveloperSyncSource, snapshot: WrongBookSnapshot) {
  return saveDeveloperVocab(source, snapshot, "overwrite");
}

export function developerVocabStore(source: DeveloperSyncSource): VocabSnapshotStore {
  let version: string | null = null;
  return {
    clientReplica: true,
    read: async () => { const stored = await readVersionedDeveloperJson(source, developerWrongBookKey(source)); version = stored.etag; return stored; },
    write: async (snapshot, etag) => { version = await writeDeveloperJson(source, developerWrongBookKey(source), snapshot, etag); },
    backup: async (snapshot, id) => { await writeDeveloperJson(source, developerWrongBookBackupKey(source, id), snapshot, null); },
    getVersion: () => version
  };
}

export function saveDeveloperVocab(source: DeveloperSyncSource, snapshot: WrongBookSnapshot | VocabSyncSnapshot, mode: "merge" | "overwrite", expectedVersion?: string | null) {
  return saveVocabSnapshot(developerVocabStore(source), source.profileId, snapshot, mode, expectedVersion);
}

export async function readDeveloperSettings(source: DeveloperSyncSource) {
  return readDeveloperJson<ToolboxSettings>(source, developerSettingsKey(source));
}

export async function writeDeveloperSettings(source: DeveloperSyncSource, settings: ToolboxSettings) {
  await writeDeveloperJson(source, developerSettingsKey(source), settings);
}

export async function testDeveloperSyncSource(source: DeveloperSyncSource) {
  if (!isDeveloperSyncSourceReady(source)) {
    throw new Error("请先填写完整的 R2 账户、桶、访问密钥和配置 ID。");
  }
  await readDeveloperJson<unknown>(source, developerSettingsKey(source));
}
