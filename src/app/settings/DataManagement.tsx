"use client";
import { englishCount } from "@/lib/english-sync";
import { cacheEnglishPacks, currentPacks } from "@/lib/client-english-packs";
import { notesCount } from "@/lib/notes-sync";
import { Dialog } from "../components/Dialog";
import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { localizePath } from "@/lib/localized-routing";
import textLists from "@/assets/js/text/list.json";
import vocabLists from "@/assets/js/vocabulary/list.json";
import notesManifest from "@/assets/js/notes/manifest.json";
import { cacheNotesPacks } from "@/lib/client-notes-data";
import {
  createToolboxBackup,
  downloadToolboxBackup,
  importToolboxBackup,
  parseToolboxBackup,
  type ToolboxBackup
} from "@/lib/client-data-management";
import { cacheTextLists, cacheVocabLists, clearOfflineCaches, readOfflineStorageSummary, type OfflineStorageSummary } from "@/lib/offline-cache";
import type { ToolboxSettings } from "@/lib/types";
import type { VocabListMeta } from "@/lib/vocab-data";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useSnackbar } from "../components/Snackbar";
import { useI18n } from "../i18n/AppI18nProvider";

function formatBytes(value: number | undefined, unavailable: string) {
  if (value === undefined) return unavailable;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function DataManagement({ fallbackSettings }: { fallbackSettings: ToolboxSettings }) {
  const router = useRouter();
  const importRef = useRef<HTMLInputElement>(null);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [offlineSummary, setOfflineSummary] = useState<OfflineStorageSummary | null>(null);
  const [pendingBackup, setPendingBackup] = useState<ToolboxBackup | null>(null);
  const [busy, setBusy] = useState<"export" | "import" | "cache" | "clear" | null>(null);
  const { locale, t } = useI18n();
  const { clearSnackbar, showSnackbar } = useSnackbar();

  const refreshOfflineSummary = useCallback(async () => {
    setOfflineSummary(await readOfflineStorageSummary());
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      const summary = await readOfflineStorageSummary();
      if (active) setOfflineSummary(summary);
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  async function exportBackup() {
    setBusy("export");
    clearSnackbar();
    try {
      downloadToolboxBackup(await createToolboxBackup(fallbackSettings));
      showSnackbar(t("data.backup.exportSuccess"));
    } catch {
      showSnackbar(t("data.backup.exportError"), "error");
    } finally {
      setBusy(null);
    }
  }

  async function selectBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) {
        setPendingBackup(null);
        showSnackbar(t("data.backup.tooLarge"), "error");
        return;
      }
      setPendingBackup(parseToolboxBackup(await file.text(), fallbackSettings));
      showSnackbar(t("data.backup.readSuccess"));
    } catch (error) {
      setPendingBackup(null);
      showSnackbar(t(error instanceof Error && error.message === "NOTES_VERSION_UNAVAILABLE" ? "notes.versionError" : "data.backup.readError"), "error");
    } finally {
      event.target.value = "";
    }
  }

  async function confirmImport() {
    if (!pendingBackup) return;
    setBusy("import");
    try {
      const result = await importToolboxBackup(pendingBackup, fallbackSettings);
      setPendingBackup(null);
      showSnackbar(t("data.backup.importSuccess", {
        wrongbookCount: result.wrongbookCount,
        masteryCount: result.masteryCount,
        englishCount: pendingBackup.schemaVersion === 3 ? englishCount(pendingBackup.english) : 0,
        notesCount: notesCount(pendingBackup.notes)
      }));
      if (result.locale !== locale) {
        const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        router.replace(localizePath(result.locale, currentUrl) as Route);
      }
    } catch (error) {
      showSnackbar(t(error instanceof Error && error.message === "NOTES_VERSION_UNAVAILABLE" ? "notes.versionError" : "data.backup.importPartial"), "error");
    } finally {
      setBusy(null);
    }
  }

  async function cacheAllLearningData() {
    if (!navigator.onLine) {
      showSnackbar(t("data.offline.offlineError"), "error");
      return;
    }
    setBusy("cache");
    try {
      const [vocab, text, notes, english] = await Promise.all([
        cacheVocabLists(vocabLists as VocabListMeta[]),
        cacheTextLists(textLists.map((item) => item.name)),
        cacheNotesPacks(notesManifest), cacheEnglishPacks()
      ]);
      await refreshOfflineSummary();
      const failed = vocab.failed + text.failed + notes.failed + english.failed;
      showSnackbar(
        t(failed > 0 ? "data.offline.cachePartial" : "data.offline.cacheSuccess", { vocabCount: vocab.cached, textCount: text.cached, notesCount: notes.cached, englishCount: english.cached, failedCount: failed }),
        failed > 0 ? "error" : "info"
      );
    } finally {
      setBusy(null);
    }
  }

  async function clearCaches() {
    if (busy || !clearDialogOpen) return;
    setBusy("clear");
    try {
      const result = await clearOfflineCaches();
      await refreshOfflineSummary();
      showSnackbar(result.deleted > 0 ? t("data.offline.clearSuccess", { count: result.deleted }) : t("data.offline.clearEmpty"));
    } catch {
      showSnackbar(t("data.offline.clearError"), "error");
    } finally {
      setBusy(null);
      setClearDialogOpen(false);
    }
  }

  return (
    <section className="settings-group" aria-labelledby="data-management-title">
      <M3eCard variant="filled">
        <div className="settings-group-content stack">
          <div className="settings-group__header">
            <p className="breadcrumb">{t("nav.settings")}</p>
            <h2 className="section-title" id="data-management-title">{t("data.title")}</h2>
            <p className="helper-text">{t("data.description")}</p>
          </div>

            <section className="settings-group-section stack" aria-label={t("data.backup.aria")}>
              <div className="spread">
                <div>
                  <h3 className="card-title">{t("data.backup.title")}</h3>
                  <p className="helper-text">{t("data.backup.description")}</p>
                </div>
                <div className="cluster">
                  <M3eButton variant="outlined" disabled={Boolean(busy)} onClick={() => void exportBackup()}>{t(busy === "export" ? "data.backup.exporting" : "data.backup.export")}</M3eButton>
                  <M3eButton variant="filled" disabled={Boolean(busy)} onClick={() => importRef.current?.click()}>{t("data.backup.select")}</M3eButton>
                  <input ref={importRef} className="hidden-input" type="file" accept=".json,application/json" onChange={(event) => void selectBackup(event)} />
                </div>
              </div>
              {pendingBackup ? (
                <div className="settings-inline-panel stack" aria-label={t("data.backup.pendingAria")}>
                  <h4 className="card-title">{t("data.backup.pending")}</h4>
                  <p className="helper-text">{t("data.backup.exportedAt", { time: new Date(pendingBackup.exportedAt).toLocaleString(locale) })}</p>
                  <div className="cluster">
                    <span className="info-chip">{t("data.backup.wrongbookCount", { count: pendingBackup.wrongbook.records.length })}</span>
                    <span className="info-chip">{t("data.backup.masteryCount", { count: pendingBackup.masteryRecords.length })}</span>
                    {pendingBackup.schemaVersion === 3 && <span className="info-chip">{t("data.backup.englishCount", { count: englishCount(pendingBackup.english) })}</span>}
                    {pendingBackup.notes ? <span className="info-chip">{t("data.backup.notesCount", { count: notesCount(pendingBackup.notes) })}</span> : null}
                    <span className="info-chip">{t(pendingBackup.edition === "senior" ? "edition.senior" : "edition.junior")}</span>
                  </div>
                  <p className="helper-text">{t("data.backup.mergeDescription")}</p>
                  {pendingBackup.schemaVersion === 3 && pendingBackup.english.deleted?.length ? (
                    <p role="alert">{t("data.backup.englishDeletes",{count:pendingBackup.english.deleted.length})}</p>
                  ) : null}
                  <div className="cluster">
                    <M3eButton variant="filled" disabled={Boolean(busy)} onClick={() => void confirmImport()}>{t(busy === "import" ? "data.backup.importing" : "data.backup.confirm")}</M3eButton>
                    <M3eButton variant="text" disabled={Boolean(busy)} onClick={() => setPendingBackup(null)}>{t("common.cancel")}</M3eButton>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="settings-group-section stack" aria-label={t("data.offline.aria")}>
              <div className="spread">
                <div>
                  <h3 className="card-title">{t("data.offline.title")}</h3>
                  <p className="helper-text">{t("data.offline.description", { vocabCount: vocabLists.length, textCount: textLists.length, notesCount: notesManifest.length, englishCount: currentPacks.length })}</p>
                </div>
                <div className="cluster">
                  <M3eButton variant="outlined" disabled={Boolean(busy)} onClick={() => void refreshOfflineSummary()}>{t("data.offline.refresh")}</M3eButton>
                  <M3eButton variant="filled" disabled={Boolean(busy)} onClick={() => void cacheAllLearningData()}>{t(busy === "cache" ? "data.offline.caching" : "data.offline.cacheAll")}</M3eButton>
                  <M3eButton variant="outlined" disabled={Boolean(busy)} onClick={() => setClearDialogOpen(true)}>{t(busy === "clear" ? "data.offline.clearing" : "data.offline.clear")}</M3eButton>
                </div>
              </div>
              <div className="offline-metrics" aria-label={t("data.offline.statusAria")}>
                {[
                  [t("data.offline.cacheGroups"), offlineSummary?.cacheCount ?? "—"],
                  [t("data.offline.cacheEntries"), offlineSummary?.entryCount ?? "—"],
                  [t("data.offline.usage"), formatBytes(offlineSummary?.usage, t("data.unavailable"))],
                  [t("data.offline.quota"), formatBytes(offlineSummary?.quota, t("data.unavailable"))]
                ].map(([title, value]) => (
                  <article key={title} className="offline-metric-content">
                      <p className="helper-text">{title}</p>
                      <div className="metric-value">{value}</div>
                    </article>
                ))}
              </div>
              <p className="helper-text">{t("data.offline.persistence", { status: offlineSummary?.persisted === undefined ? t("data.unavailable") : offlineSummary.persisted ? t("data.offline.enabled") : t("data.offline.disabled") })}</p>
            </section>
        </div>
      </M3eCard>
      <Dialog open={clearDialogOpen} dismissible disableClose={Boolean(busy)} closeLabel={t("common.cancel")} onClosed={() => setClearDialogOpen(false)} aria-label={t("data.offline.clear")}>
        <div slot="header">{t("data.offline.clear")}</div>
        <p>{t("data.offline.clearConfirm")}</p>
        <div slot="actions">
          <M3eButton variant="text" disabled={Boolean(busy)} onClick={() => setClearDialogOpen(false)}>{t("common.cancel")}</M3eButton>
          <M3eButton variant="text" disabled={Boolean(busy)} onClick={() => void clearCaches()}>{t(busy === "clear" ? "data.offline.clearing" : "data.offline.clear")}</M3eButton>
        </div>
      </Dialog>
    </section>
  );
}
