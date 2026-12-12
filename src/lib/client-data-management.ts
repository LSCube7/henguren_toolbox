"use client";

import { getClientId, importWrongBookSnapshot, readLocalWrongBook } from "./client-wrongbook";
import { mergeMasteryRecords, readMasteryRecords, reconcileMasteryRecords } from "./client-mastery";
import { exportNotesHistory, importNotesHistory } from "./client-notes-progress";
import { parseNotesHistory, type NotesSyncSnapshot } from "./notes-sync";
import { readClientSettings, writeClientSettings } from "./client-settings";
import { editionStorageKey, writeEdition, type Edition } from "./edition";
import type { MasteryRecord } from "./mastery";
import { onboardingChangeEvent, onboardingStorageKey, readOnboardingState, type OnboardingState } from "./onboarding";
import { defaultSettings, normalizeToolboxSettings, type ToolboxSettings, type WrongBookSnapshot } from "./types";

export type BackupMasteryRecord = MasteryRecord;

type ToolboxBackupBase = {
  app: "henguren-toolbox-v3";
  exportedAt: string;
  settings: ToolboxSettings;
  edition: Edition;
  onboarding: OnboardingState;
  wrongbook: WrongBookSnapshot;
  masteryRecords: BackupMasteryRecord[];
};

export type ToolboxBackupV1 = ToolboxBackupBase & {
  schemaVersion: 1;
  /** Legacy backups have no notes field and must not clear local notes progress. */
  notes?: undefined;
};

export type ToolboxBackupV2 = ToolboxBackupBase & {
  schemaVersion: 2;
  notes: NotesSyncSnapshot;
};

export type ToolboxBackup = ToolboxBackupV1 | ToolboxBackupV2;

export async function createToolboxBackup(fallbackSettings = defaultSettings): Promise<ToolboxBackupV2> {
  const edition = localStorage.getItem(editionStorageKey) === "senior" ? "senior" : "junior";
  const [wrongbook, masteryRecords, notes] = await Promise.all([readLocalWrongBook(getClientId()), readMasteryRecords(), exportNotesHistory()]);
  const settings = readClientSettings(fallbackSettings);
  return {
    app: "henguren-toolbox-v3",
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    settings: { ...settings, developerMode: false },
    edition,
    onboarding: readOnboardingState(),
    wrongbook,
    masteryRecords,
    notes
  };
}

export function parseToolboxBackup(raw: string, fallbackSettings = defaultSettings): ToolboxBackup {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("这不是受支持的恨古人工具箱备份文件。");
  }
  const source = parsed as Record<string, unknown>;
  if (source.app !== "henguren-toolbox-v3" || (source.schemaVersion !== 1 && source.schemaVersion !== 2)) {
    throw new Error("这不是受支持的恨古人工具箱备份文件。");
  }
  if (!source.settings || typeof source.settings !== "object" || !source.wrongbook || typeof source.wrongbook !== "object" || !Array.isArray((source.wrongbook as { records?: unknown }).records)) {
    throw new Error("备份文件缺少设置或错题本数据。");
  }
  const masteryRecords = Array.isArray(source.masteryRecords)
    ? source.masteryRecords
        .filter((record): record is BackupMasteryRecord => {
          if (!record || typeof record !== "object" || typeof record.id !== "string") return false;
          if (!(["learning", "reviewing", "mastered"] as const).includes(record.level)) return false;
          return !Number.isNaN(Date.parse(record.updatedAt)) && !Number.isNaN(Date.parse(record.nextReviewAt));
        })
        .map((record) => ({
          ...record,
          correctStreak: Math.max(0, Number(record.correctStreak) || 0),
          reviewCount: Math.max(0, Number(record.reviewCount) || 0)
        }))
    : [];
  const base: ToolboxBackupBase = {
    app: "henguren-toolbox-v3",
    exportedAt: String(source.exportedAt ?? new Date(0).toISOString()),
    settings: normalizeToolboxSettings(source.settings, fallbackSettings),
    edition: source.edition === "senior" ? "senior" : "junior",
    onboarding: {
      completed: Boolean((source.onboarding as Partial<OnboardingState> | undefined)?.completed),
      version: 1,
      completedAt: (source.onboarding as Partial<OnboardingState> | undefined)?.completedAt
    },
    wrongbook: source.wrongbook as WrongBookSnapshot,
    masteryRecords
  };
  if (source.schemaVersion === 1) return { ...base, schemaVersion: 1 };
  if (!("notes" in source)) throw new Error("备份文件缺少课下注释进度数据。");
  return { ...base, schemaVersion: 2, notes: parseNotesHistory(source.notes, "backup") };
}

export async function importToolboxBackup(backup: ToolboxBackup, fallbackSettings = defaultSettings) {
  // Check for known conflicts before changing any of the other local stores.
  // The notes transaction also checks for writes from other tabs.
  if (backup.schemaVersion === 2) await importNotesHistory(backup.notes, true);
  const [wrongbook] = await Promise.all([importWrongBookSnapshot(backup.wrongbook), mergeMasteryRecords(backup.masteryRecords)]);
  await reconcileMasteryRecords(wrongbook.records, wrongbook.deletedRecords);
  if (backup.schemaVersion === 2) await importNotesHistory(backup.notes);
  const currentSettings = readClientSettings(fallbackSettings);
  const restoredSettings = normalizeToolboxSettings({
    ...backup.settings,
    developerMode: currentSettings.developerMode,
    updatedAt: new Date().toISOString()
  }, fallbackSettings);
  writeClientSettings(restoredSettings);
  writeEdition(backup.edition);
  localStorage.setItem(onboardingStorageKey, JSON.stringify(backup.onboarding));
  window.dispatchEvent(new Event("henguren-theme-change"));
  window.dispatchEvent(new Event(onboardingChangeEvent));
  return { wrongbookCount: backup.wrongbook.records.length, masteryCount: backup.masteryRecords.length, locale: restoredSettings.locale };
}

export function downloadToolboxBackup(backup: ToolboxBackup) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `henguren_backup_${backup.exportedAt.replaceAll(":", "-").replaceAll(".", "-")}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
