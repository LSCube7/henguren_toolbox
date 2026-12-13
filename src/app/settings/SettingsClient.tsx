"use client";

import { NotesModeGroup } from "../notes/NotesModeGroup";
import { TextField } from "@/app/components/TextField";

import { M3eButton } from "@m3e/react/button";
import { M3eCard } from "@m3e/react/card";
import { M3eSwitch } from "@m3e/react/switch";

import { usePathname, useRouter } from "next/navigation";
import type { Route } from "next";
import { useMemo, useState } from "react";
import { useOnlineStatus } from "@/lib/offline-cache";
import { SettingsSection } from "../components/SettingsSection";
import { useSnackbar } from "../components/Snackbar";
import { ThemePicker } from "../components/ThemePicker";
import { defaultSettingsForLocale, type ToolboxSettings } from "@/lib/types";
import { useEdition, writeEdition, type Edition } from "@/lib/edition";
import { restartOnboarding } from "@/lib/onboarding";
import { LearningOwnerGate } from "../components/LearningOwnerGate";
import { DataManagement } from "./DataManagement";
import { readDeveloperSyncSource } from "@/lib/developer-sync-config";
import { useI18n } from "../i18n/AppI18nProvider";
import type { AppLocale } from "@/i18n/config";
import { useClientSettings, writeClientSettings } from "@/lib/client-settings";
import { localizePath, stripLocalePrefix } from "@/lib/localized-routing";

function checkedFrom(event: Event | React.FormEvent<HTMLElement>) {
  return Boolean((event.currentTarget as HTMLElement & { checked?: boolean }).checked);
}

export function SettingsClient() {
  const router = useRouter();
  const pathname = usePathname();
  const { locale, t } = useI18n();
  const fallbackSettings = useMemo(() => defaultSettingsForLocale(locale), [locale]);
  const settings = useClientSettings(fallbackSettings);
  const edition = useEdition();
  const online = useOnlineStatus();
  const [syncing, setSyncing] = useState(false);
  const [countDraft, setCountDraft] = useState<string | null>(null);
  const count = countDraft ?? String(settings.defaultTestCount);
  const invalidCount = !Number.isInteger(Number(count)) || Number(count) < 1 || Number(count) > 200;
  const { showSnackbar } = useSnackbar();

  function update(next: Partial<ToolboxSettings>) {
    const value = { ...settings, ...next, updatedAt: new Date().toISOString() };
    writeClientSettings(value);
    window.dispatchEvent(new Event("henguren-theme-change"));
    if (next.locale && next.locale !== locale) {
      const currentUrl = `${stripLocalePrefix(pathname)}${window.location.search}${window.location.hash}`;
      router.replace(localizePath(next.locale, currentUrl) as Route);
    }
  }

  async function syncSettings() {
    if (syncing || !online) return;
    setSyncing(true);
    try {
      await uploadSettings();
    } catch {
      showSnackbar(t("settings.sync.error", { status: "UPLOAD_FAILED" }), "error");
    } finally {
      setSyncing(false);
    }
  }

  async function uploadSettings() {
    const developerSourceValue = readDeveloperSyncSource();
    if (developerSourceValue) {
      const { writeDeveloperSettings } = await import("@/lib/developer-sync-source");
      await writeDeveloperSettings(developerSourceValue, {
        ...settings,
        schemaVersion: 1,
        updatedAt: new Date().toISOString()
      });
      showSnackbar(t("settings.sync.customSuccess"));
      return;
    }
    const response = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings)
    });
    if (response.status === 401) {
      showSnackbar(t("settings.sync.signInRequired"), "error");
      return;
    }
    showSnackbar(response.ok ? t("settings.sync.cloudSuccess") : t("settings.sync.error", { status: response.status }), response.ok ? "info" : "error");
  }

  function restartInitialGuide() {
    restartOnboarding();
    const returnTo = localizePath(locale, "/settings");
    router.push(localizePath(locale, `/onboarding?returnTo=${encodeURIComponent(returnTo)}&restart=1`) as Route);
  }

  return (
    <div className="stack">
      <M3eCard variant="filled">
        <div className="settings-group-content settings-list">
          <SettingsSection
            title="settings.learningStage.title"
            description="settings.learningStage.description"
            control={<NotesModeGroup<Edition> size="medium" label="settings.learningStage.title" value={edition}
              options={[["junior", "edition.junior"], ["senior", "edition.senior"]]} onChange={writeEdition} />}
          />
          <SettingsSection
            title="language.setting.title"
            description="language.setting.description"
            control={<NotesModeGroup<AppLocale> size="medium" label="language.setting.title" value={locale}
              options={[["zh-CN", "language.zh-CN"], ["en-US", "language.en-US"]]} onChange={(locale) => update({ locale })} />}
          />
          <SettingsSection title="settings.appearance.title" description="settings.appearance.description" control={<ThemePicker settings={settings} onChange={update} />} />
        </div>
      </M3eCard>
      <M3eCard variant="filled">
        <div className="settings-group-content settings-list">
          <h2 className="section-title">{t("nav.vocab")}</h2>
          <SettingsSection
            nested
            title="settings.hint.title"
            description="settings.hint.description"
            control={<M3eSwitch aria-label={t("settings.hint.title")} checked={settings.showHint} onInput={(event) => update({ showHint: checkedFrom(event) })} />}
          />
          <SettingsSection
            nested title="settings.slip.title"
            description="settings.slip.description"
            control={<M3eSwitch aria-label={t("settings.slip.title")} checked={settings.enableSlipDetection} onInput={(event) => update({ enableSlipDetection: checkedFrom(event) })} />}
          />
          <SettingsSection
            nested title="settings.testCount.title"
            description="settings.testCount.description"
            control={<TextField label={t("settings.testCount.label")} type="number" min={1} max={200} required
              value={count} error={invalidCount} hideSubscript={!invalidCount}
              supportingText={invalidCount ? t("settings.testCount.error") : undefined}
              onInput={(event) => {
                const input = event.currentTarget;
                setCountDraft(input.value);
                if (input.validity.valid) update({ defaultTestCount: input.valueAsNumber });
              }}
              onBlur={() => setCountDraft(null)} />}
          />
        </div>
      </M3eCard>
      <M3eCard variant="filled">
        <div className="settings-group-content settings-list">
          <SettingsSection
            title="settings.sync.title"
            description="settings.sync.description"
            control={<M3eButton variant="tonal" disabled={!online || syncing} onClick={() => void syncSettings()}>
              {t(!online ? "vocab.offline" : syncing ? "sync.syncing" : "settings.sync.action")}
            </M3eButton>}
          />
          <SettingsSection
            title="settings.onboarding.title"
            description="settings.onboarding.description"
            control={<M3eButton variant="outlined" onClick={restartInitialGuide}>{t("settings.onboarding.action")}</M3eButton>}
          />
          <SettingsSection title="guide.replay.title" description="guide.replay.description"
            control={<M3eButton variant="outlined" onClick={() => router.push(localizePath(locale, "/?tour=1") as Route)}>{t("guide.start")}</M3eButton>} />
        </div>
      </M3eCard>
      <LearningOwnerGate><DataManagement fallbackSettings={fallbackSettings} /></LearningOwnerGate>
      <section className="settings-group" aria-labelledby="advanced-settings-title">
        <M3eCard variant="filled">
          <div className="settings-group-content stack">
            <div className="settings-group__header">
              <h2 className="section-title" id="advanced-settings-title">
                {t("settings.advanced.title")}
              </h2>
              <p className="helper-text">{t("settings.advanced.description")}</p>
            </div>
            <SettingsSection
              nested title="settings.developerMode.title"
              description="settings.developerMode.description"
              control={<M3eSwitch aria-label={t("settings.developerMode.title")} checked={Boolean(settings.developerMode)} onInput={(event) => update({ developerMode: checkedFrom(event) })} />}
            />
          </div>
        </M3eCard>
      </section>
    </div>
  );
}
