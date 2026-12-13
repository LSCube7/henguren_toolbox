"use client";

import { TextField } from "@/app/components/TextField";
import { SelectField } from "@/app/components/SelectField";
import { PageHeader } from "../components/PageHeader";
import { NotesModeGroup } from "../notes/NotesModeGroup";
import { NotesProgressIndicator } from "../notes/NotesProgressIndicator";
import { WrongBookPaginator } from "./WrongBookPaginator";
import { M3eOption } from "@m3e/react/option";
import { Dialog as M3eDialog } from "@/app/components/Dialog";
import { M3eLoadingIndicator } from "@m3e/react/loading-indicator";
import { M3eButton } from "@m3e/react/button";
import { M3eFilterChip } from "@m3e/react/chips";
import { M3eSwitch } from "@m3e/react/switch";

import list from "@/assets/js/vocabulary/list.json";
import {
  addWrongWord,
  undoSessionNewWords,
  canonicalizeLocalWrongBookRecordIds,
  deleteWrongBatch,
  deleteWrongRecord,
  downloadJson,
  getClientId,
  getWrongBookBatches,
  importWrongBookSnapshot,
  readLocalWrongBook
} from "@/lib/client-wrongbook";
import { evaluateAnswer, pickWords } from "@/lib/quiz-engine";
import { mergeUploadWrongBook, overwriteCloudWrongBook, pullAndMergeWrongBook, readWrongBookSyncSummary, type WrongBookSyncSummary } from "@/lib/client-sync";
import { learningChangeEventKey } from "@/lib/client-learning-storage";
import { useLearningSync } from "@/lib/client-auto-sync";
import { LearningAutoSyncControls } from "../components/LearningAutoSyncControls";
import { developerSyncSourceIdentity, readDeveloperSyncSource } from "@/lib/developer-sync-config";
import { deleteMasteryRecord, readMasteryMap, reconcileMasteryRecords, recordMasteryResult } from "@/lib/client-mastery";
import { isMasteryDue, isMasteryLearning, type MasteryRecord } from "@/lib/mastery";
import { MaterialIcon } from "../components/MaterialIcon";
import { cacheVocabLists, readVocabCacheStates, useOnlineStatus, type VocabCacheState } from "@/lib/offline-cache";
import { defaultSettings, defaultSettingsForLocale, type ToolboxSettings, type VocabDefinitionLanguage, type WrongBookSnapshot, type VocabWord } from "@/lib/types";
import { getBookCode, getBookTitle, loadVocabList, type VocabListMeta } from "@/lib/vocab-data";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useSnackbar } from "../components/Snackbar";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { MaterialSymbolName } from "@/generated/material-symbols";
import { useI18n } from "../i18n/AppI18nProvider";
import type { MessageKey } from "@/i18n/config";
import { readClientSettings, writeClientSettings } from "@/lib/client-settings";
import { wrongBookRecordId } from "@/lib/wrongbook";
import { localizePath } from "@/lib/localized-routing";

type UploadedList = VocabListMeta & { words: VocabWord[] };
type TestWord = VocabWord & { wrongRecordId?: string };
type TestMode = "all" | "custom";
type Screen = "select" | "testing" | "result" | "wrongbook";
type WrongBookView = "words" | "batches";
type MasteryFilter = "all" | "due" | "learning" | "mastered";
type CloudAction = "pull" | "overwrite" | "merge";
type AnswerOutcome = "correct" | "wrong";
type DefinitionLanguageMode = "all" | VocabDefinitionLanguage;
type OverwriteTarget = { identity: string; source: "account" | "custom"; name?: string; profileId?: string; version?: string };

const books = Array.from(new Set(list.map((item) => getBookCode(item.name)))).map((code) => ({ code, title: getBookTitle(code) }));
const visibleCustomListCount = 3;
const masteryFilterOptions: ReadonlyArray<readonly [MasteryFilter, MessageKey]> = [
  ["all", "vocab.filter.all"],
  ["due", "vocab.filter.due"],
  ["learning", "vocab.filter.learning"],
  ["mastered", "vocab.filter.mastered"]
];

const cloudActionIcon: Record<CloudAction, MaterialSymbolName> = {
  pull: "cloud_download",
  overwrite: "cloud_upload",
  merge: "cloud_sync"
};

const cloudActionLabel: Record<CloudAction, MessageKey> = {
  pull: "user.wrongbookSync.pulling",
  overwrite: "user.wrongbookSync.overwriting",
  merge: "user.wrongbookSync.merging"
};

function cloudSyncMessageKey(summary: WrongBookSyncSummary): MessageKey {
  if (summary.status === "offline") {
    if (summary.source === "custom") return "sync.detail.customOffline";
    return summary.unavailableReason === "server-unavailable" ? "sync.detail.serverUnavailable" : "sync.detail.offline";
  }
  if (summary.status === "error") {
    if (summary.source === "local") return "user.wrongbookSync.loadError";
    return summary.source === "custom" ? "sync.detail.customError" : "sync.detail.cloudError";
  }
  if (summary.status === "ready") return summary.source === "custom" ? "sync.detail.customReady" : "sync.detail.ready";
  if (summary.status === "synced") return "sync.synced";
  return "sync.detail.signedOut";
}

function cloudSyncIcon(summary: WrongBookSyncSummary | null, syncing: boolean): MaterialSymbolName {
  if (syncing) return "cloud_sync";
  if (summary?.status === "offline" || summary?.status === "signed-out") return "cloud_off";
  if (summary?.status === "error") return "cloud_alert";
  if (summary?.status === "synced") return "cloud_done";
  return "cloud_sync";
}

function getOverwriteTarget(summary: WrongBookSyncSummary | null): OverwriteTarget | null {
  if (summary?.status !== "ready" && summary?.status !== "synced") return null;
  if (summary.source === "custom") {
    const source = readDeveloperSyncSource();
    return source ? { identity: developerSyncSourceIdentity(source), source: "custom", profileId: source.profileId, version: summary.cloudVersion } : null;
  }
  return summary.user ? { identity: `account:${summary.user.id}`, source: "account", name: summary.user.name, version: summary.cloudVersion } : null;
}

function syncErrorCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) return "SYNC_FAILED";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : "SYNC_FAILED";
}

function syncErrorMessageKey(error: unknown): MessageKey {
  switch (syncErrorCode(error)) {
    case "LOCAL_APPLY_FAILED": return "user.wrongbookSync.localApplyFailed";
    case "BACKUP_FAILED": return "user.wrongbookSync.backupFailed";
    case "SYNC_CONFLICT": return "user.wrongbookSync.conflict";
    case "UNAUTHORIZED": return "user.wrongbookSync.unauthorized";
    case "TARGET_CHANGED": return "user.wrongbookSync.targetChanged";
    case "OFFLINE": return "user.wrongbookSync.offline";
    default: return "user.wrongbookSync.error";
  }
}

function nowStamp() {
  return new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
}

function normalizeCustomWords(words: VocabWord[], sourceName: string, sourceTitle: string) {
  return words.map((word) => ({ ...word, sourceName, sourceTitle }));
}

function displayVocabularyTitle(title: string) {
  return title.replace("选择性必修", "选必");
}

function getSavedQuizSettings() {
  const fallback = {
    showHint: defaultSettings.showHint,
    enableSlipDetection: defaultSettings.enableSlipDetection,
    defaultTestCount: defaultSettings.defaultTestCount,
    vocabDefinitionLanguages: defaultSettings.vocabDefinitionLanguages
  };
  if (typeof window === "undefined") return fallback;
  try {
    const saved = localStorage.getItem("henguren-v3-settings");
    const parsed = saved ? (JSON.parse(saved) as Partial<ToolboxSettings>) : {};
    const languages = Array.isArray(parsed.vocabDefinitionLanguages)
      ? parsed.vocabDefinitionLanguages.filter((language): language is VocabDefinitionLanguage => language === "zh" || language === "en")
      : fallback.vocabDefinitionLanguages;
    return {
      ...fallback,
      ...parsed,
      vocabDefinitionLanguages: languages.length > 0 ? languages : fallback.vocabDefinitionLanguages
    };
  } catch {
    return fallback;
  }
}

function persistDefinitionLanguages(languages: VocabDefinitionLanguage[], fallbackSettings: ToolboxSettings) {
  const settings = readClientSettings(fallbackSettings);
  writeClientSettings({ ...settings, vocabDefinitionLanguages: languages, updatedAt: new Date().toISOString() });
}

function valueFrom(event: Event | FormEvent<HTMLElement>) {
  return String((event.currentTarget as HTMLElement & { value?: string }).value ?? "");
}

function checkedFrom(event: Event | FormEvent<HTMLElement>) {
  return Boolean((event.currentTarget as HTMLElement & { checked?: boolean }).checked);
}

function toggleValue(current: string[], value: string) {
  return current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
}

function toVocabWord(word: TestWord): VocabWord {
  return {
    word: word.word,
    en_definition: word.en_definition,
    zh_definition: word.zh_definition,
    sourceName: word.sourceName,
    sourceTitle: word.sourceTitle
  };
}

function masteryMessageKey(record: MasteryRecord | undefined): MessageKey {
  if (!record) return "vocab.mastery.new";
  if (record.level === "mastered") return "vocab.mastery.mastered";
  if (record.level === "reviewing") return "vocab.mastery.reviewing";
  return "vocab.mastery.learning";
}

function getDefinitionLanguageMode(languages: VocabDefinitionLanguage[]): DefinitionLanguageMode {
  if (languages.includes("zh") && languages.includes("en")) return "all";
  return languages.includes("zh") ? "zh" : "en";
}

function getVisibleDefinitionLanguages(word: VocabWord | undefined, selected: VocabDefinitionLanguage[]) {
  if (!word) return selected;
  const hasDefinitions = (language: VocabDefinitionLanguage) =>
    language === "en" ? word.en_definition.length > 0 : word.zh_definition.length > 0;
  const selectedWithDefinitions = selected.filter(hasDefinitions);
  if (selectedWithDefinitions.length > 0) return selectedWithDefinitions;
  const fallback = (["en", "zh"] as const).filter(hasDefinitions);
  return fallback.length > 0 ? fallback : selected;
}

async function loadWrongBookData(clientId: string) {
  const [wrongBookResult] = await Promise.allSettled([canonicalizeLocalWrongBookRecordIds(clientId)]);
  const [masteryResult] = await Promise.allSettled([
    wrongBookResult.status === "fulfilled"
      ? reconcileMasteryRecords(wrongBookResult.value.records, wrongBookResult.value.deletedRecords)
      : readMasteryMap()
  ]);
  return [wrongBookResult, masteryResult] as const;
}

function wrongBookLoadErrorKey(error: unknown): MessageKey {
  return error instanceof Error && error.message.includes("IDB_UPGRADE_BLOCKED")
    ? "vocab.wrongbookLoadBlocked"
    : "vocab.wrongbookLoadError";
}

export function VocabClient() {
  const router = useRouter();
  const { locale, t } = useI18n();
  const fallbackSettings = useMemo(() => defaultSettingsForLocale(locale), [locale]);
  const { clearSnackbar, showSnackbar } = useSnackbar();
  const online = useOnlineStatus();
  const sync = useLearningSync();
  const cloudSummary = sync.summary;
  const [screen, setScreen] = useState<Screen>("select");
  const [selectedUnits, setSelectedUnits] = useState<string[]>([]);
  const [uploadedLists, setUploadedLists] = useState<UploadedList[]>([]);
  const [selectedUploadedIds, setSelectedUploadedIds] = useState<string[]>([]);
  const [testMode, setTestMode] = useState<TestMode>("all");
  const [savedQuizSettings] = useState(getSavedQuizSettings);
  const [testCount, setTestCount] = useState(String(savedQuizSettings.defaultTestCount));
  const invalidCount = testMode === "custom" && (!Number.isSafeInteger(Number(testCount)) || Number(testCount) < 1);
  const [showHint, setShowHint] = useState(savedQuizSettings.showHint);
  const [enableSlipDetection, setEnableSlipDetection] = useState(savedQuizSettings.enableSlipDetection);
  const [definitionLanguages, setDefinitionLanguages] = useState<VocabDefinitionLanguage[]>(savedQuizSettings.vocabDefinitionLanguages);
  const [batchName, setBatchName] = useState("");
  const [testNo, setTestNo] = useState("");
  const existingWrongIdsRef = useRef<string[]>([]);
  const [sessionUndone, setSessionUndone] = useState(false);
  const [resultBusy, setResultBusy] = useState(false);
  const resultActionRef = useRef(false);
  const [testWords, setTestWords] = useState<TestWord[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [answerFeedback, setAnswerFeedback] = useState("");
  const [pendingSlip, setPendingSlip] = useState(false);
  const [answerOutcome, setAnswerOutcome] = useState<AnswerOutcome | null>(null);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [correctWords, setCorrectWords] = useState<VocabWord[]>([]);
  const [incorrectWords, setIncorrectWords] = useState<TestWord[]>([]);
  const [wrongBook, setWrongBook] = useState<WrongBookSnapshot | null>(null);
  const [wrongBookSearch, setWrongBookSearchState] = useState("");
  const [pagination, setPagination] = useState({ key: "", pageIndex: 0, pageSize: 20 });
  const [wrongBookSource, setWrongBookSourceState] = useState("all");
  const [masteryFilter, setMasteryFilterState] = useState<MasteryFilter>("all");
  const [masteryById, setMasteryById] = useState<Record<string, MasteryRecord>>({});
  const [wrongBookView, setWrongBookViewState] = useState<WrongBookView>("words");
  const [testSource, setTestSource] = useState<"selection" | "wrongbook">("selection");
  const [loading, setLoading] = useState(false);
  const [cloudAction, setCloudAction] = useState<CloudAction | null>(null);
  const [overwriteDialogOpen, setOverwriteDialogOpen] = useState(false);
  const [overwriteTarget, setOverwriteTarget] = useState<OverwriteTarget | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);
  const [vocabCacheStates, setVocabCacheStates] = useState<Record<string, VocabCacheState>>({});
  const [customListDialogOpen, setCustomListDialogOpen] = useState(false);
  const customListRef = useRef<HTMLInputElement>(null);
  const importWrongBookRef = useRef<HTMLInputElement>(null);
  const answerInputRef = useRef<HTMLInputElement | null>(null);
  const screenHeading = useRef<HTMLHeadingElement>(null);
  const previousScreen = useRef(screen);
  const answerSubmissionRef = useRef(false);
  const blankAnswerSpaceArmedRef = useRef(false);
  const clientId = useMemo(() => (typeof window === "undefined" ? "server" : getClientId()), []);
  const currentWord = testWords[currentIndex];
  const definitionLanguageMode = getDefinitionLanguageMode(definitionLanguages);
  const visibleDefinitionLanguages = getVisibleDefinitionLanguages(currentWord, definitionLanguages);

  const applyWrongBookData = useCallback((results: Awaited<ReturnType<typeof loadWrongBookData>>) => {
    const [wrongBookResult, masteryResult] = results;
    if (wrongBookResult.status === "fulfilled") {
      setWrongBook(wrongBookResult.value);
    } else {
      showSnackbar(t(wrongBookLoadErrorKey(wrongBookResult.reason)), "error");
    }

    if (masteryResult.status === "fulfilled") {
      setMasteryById(masteryResult.value);
    } else {
      if (wrongBookResult.status === "fulfilled") showSnackbar(t("vocab.masteryLoadError"), "error");
    }
    return wrongBookResult.status === "fulfilled" && masteryResult.status === "fulfilled";
  }, [showSnackbar, t]);

  const refreshWrongBook = useCallback(async () => {
    return applyWrongBookData(await loadWrongBookData(clientId));
  }, [applyWrongBookData, clientId]);

  const reloadLearning = useCallback(() => refreshWrongBook(), [refreshWrongBook]);

  useEffect(() => {
    let active = true;
    async function loadWrongBook() {
      const results = await loadWrongBookData(clientId);
      if (!active) return;
      applyWrongBookData(results);
    }
    void loadWrongBook();
    return () => {
      active = false;
    };
  }, [applyWrongBookData, clientId]);

  useEffect(() => {
    const reload = () => { void reloadLearning(); };
    const stored = (event: StorageEvent) => { if (event.key === learningChangeEventKey) reload(); };
    window.addEventListener(learningChangeEventKey, reload);
    window.addEventListener("storage", stored);
    return () => { window.removeEventListener(learningChangeEventKey, reload); window.removeEventListener("storage", stored); };
  }, [reloadLearning]);

  const selectedMetas = useMemo(() => list.filter((item) => selectedUnits.includes(item.name)) as VocabListMeta[], [selectedUnits]);
  const selectedCustomLists = useMemo(() => uploadedLists.filter((item) => selectedUploadedIds.includes(item.name)), [selectedUploadedIds, uploadedLists]);
  const visibleCustomLists = uploadedLists.slice(0, visibleCustomListCount);
  const hiddenCustomLists = uploadedLists.slice(visibleCustomListCount);
  const customOverflowCount = uploadedLists.length - visibleCustomListCount;
  const selectedHiddenCustomCount = hiddenCustomLists.filter((item) => selectedUploadedIds.includes(item.name)).length;
  const hiddenCustomSelectionState = selectedHiddenCustomCount === 0 ? "none" : selectedHiddenCustomCount === hiddenCustomLists.length ? "all" : "partial";
  const hiddenCustomSelectionIcon = hiddenCustomSelectionState === "all" ? "✓" : hiddenCustomSelectionState === "partial" ? "−" : "□";
  const hiddenCustomSelectionText = t(hiddenCustomSelectionState === "all" ? "vocab.hidden.all" : hiddenCustomSelectionState === "partial" ? "vocab.hidden.partial" : "vocab.hidden.none");
  const hasSelection = selectedMetas.length > 0 || selectedCustomLists.length > 0;
  const wrongRecords = wrongBook?.records ?? [];
  const wrongBookSources = Array.from(new Set(wrongRecords.map((record) => record.sourceName))).sort();
  const wrongBookBatches = getWrongBookBatches(wrongRecords);
  const filteredWrongRecords = wrongRecords.filter((record) => {
    const keywordMatch = record.word.toLowerCase().includes(wrongBookSearch.toLowerCase());
    const sourceMatch = wrongBookSource === "all" || record.sourceName === wrongBookSource;
    const mastery = masteryById[record.id];
    const masteryMatch =
      masteryFilter === "all" ||
      (masteryFilter === "due" && isMasteryDue(mastery)) ||
      (masteryFilter === "learning" && isMasteryLearning(mastery)) ||
      (masteryFilter === "mastered" && mastery?.level === "mastered");
    return keywordMatch && sourceMatch && masteryMatch;
  });
  const paginationKey = JSON.stringify([wrongBookSearch, wrongBookSource, masteryFilter, wrongBookView]);
  const wrongBookLength = wrongBookView === "words" ? filteredWrongRecords.length : wrongBookBatches.length;
  const pageIndex = pagination.key === paginationKey
    ? Math.min(pagination.pageIndex, Math.max(0, Math.ceil(wrongBookLength / pagination.pageSize) - 1))
    : 0;
  const pageStart = pageIndex * pagination.pageSize;
  function setWrongBookSearch(value: string) {
    setPagination((current) => ({ ...current, key: "", pageIndex: 0 }));
    setWrongBookSearchState(value);
  }

  function setWrongBookSource(value: string) {
    setPagination((current) => ({ ...current, key: "", pageIndex: 0 }));
    setWrongBookSourceState(value);
  }

  function setMasteryFilter(value: MasteryFilter) {
    setPagination((current) => ({ ...current, key: "", pageIndex: 0 }));
    setMasteryFilterState(value);
  }

  function setWrongBookView(value: WrongBookView) {
    setPagination((current) => ({ ...current, key: "", pageIndex: 0 }));
    setWrongBookViewState(value);
  }

  const selectedCacheStates = selectedMetas.map((meta) => vocabCacheStates[meta.name] ?? "missing");
  const cachedUnitCount = selectedCacheStates.filter((state) => state === "cached").length;
  const missingUnitCount = selectedMetas.length - cachedUnitCount;
  const selectionBusy = loading || cacheBusy;
  const selectionActionStatus = (
    <span className="vocab-selection-loading-slot" role="status" aria-live="polite">
      {selectionBusy ? <M3eLoadingIndicator aria-label={t(loading ? "vocab.preparing" : "vocab.caching")} /> : null}
    </span>
  );

  function toggleBook(bookCode: string) {
    const units = list.filter((item) => getBookCode(item.name) === bookCode).map((item) => item.name);
    const allSelected = units.every((unit) => selectedUnits.includes(unit));
    setSelectedUnits((current) => (allSelected ? current.filter((item) => !units.includes(item)) : Array.from(new Set([...current, ...units]))));
  }

  function selectDefinitionLanguageMode(mode: DefinitionLanguageMode) {
    const next: VocabDefinitionLanguage[] = mode === "all" ? ["en", "zh"] : [mode];
    setDefinitionLanguages(next);
    persistDefinitionLanguages(next, fallbackSettings);
    clearSnackbar();
  }

  async function uploadCustomList(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) return;
    const parsedLists = await Promise.all(
      files.map(async (file) => {
        const parsed = JSON.parse(await file.text()) as { vocabulary?: VocabWord[] } | VocabWord[];
        const words = Array.isArray(parsed) ? parsed : parsed.vocabulary ?? [];
        const id = `custom-${crypto.randomUUID()}`;
        const title = file.name.replace(/\.json$/i, "");
        return { name: id, title, words: normalizeCustomWords(words, id, title) };
      })
    );
    setUploadedLists((current) => [...current, ...parsedLists]);
    setSelectedUploadedIds((current) => [...current, ...parsedLists.map((item) => item.name)]);
    event.target.value = "";
  }

  async function refreshVocabCacheStates(metas = selectedMetas) {
    if (metas.length === 0) {
      setVocabCacheStates({});
      return;
    }
    setVocabCacheStates(await readVocabCacheStates(metas));
  }

  async function cacheSelectedUnits(manual = true) {
    if (selectedMetas.length === 0) {
      if (manual) showSnackbar(t("vocab.cache.selectRequired"), "error");
      return;
    }
    if (!online) {
      if (manual) showSnackbar(t("vocab.cache.offline"), "error");
      return;
    }

    setCacheBusy(true);
    try {
      const result = await cacheVocabLists(selectedMetas);
      await refreshVocabCacheStates();
      if (manual) {
        showSnackbar(
          result.failed > 0 ? t("vocab.cache.partial", { cached: result.cached, failed: result.failed }) : t("vocab.cache.success", { count: result.cached }),
          result.failed > 0 ? "error" : "info"
        );
      } else if (result.failed > 0) {
        showSnackbar(t("vocab.cache.autoPartial", { failed: result.failed }), "error");
      }
    } finally {
      setCacheBusy(false);
    }
  }

  function openCustomListDialog() {
    setCustomListDialogOpen(true);
  }

  function closeCustomListDialog() {
    setCustomListDialogOpen(false);
  }

  useEffect(() => {
    let active = true;
    async function loadCacheStates() {
      const states = await readVocabCacheStates(selectedMetas);
      if (active) setVocabCacheStates(states);
    }
    if (screen === "select") void loadCacheStates();
    return () => {
      active = false;
    };
  }, [screen, selectedMetas]);

  async function startTest(source: "selection" | "wrongbook" = "selection") {
    setLoading(true);
    clearSnackbar();
    try {
      if (source === "selection" && selectedMetas.length > 0 && online) {
        await cacheSelectedUnits(false);
      }
      const testWordsSource =
        source === "wrongbook"
          ? filteredWrongRecords.map((record) => ({
              word: record.word,
              en_definition: record.definitions ?? [],
              zh_definition: record.zhDefinitions ?? [],
              sourceName: record.sourceName,
              sourceTitle: record.sourceTitle ?? record.sourceName,
              wrongRecordId: record.id
            }))
          : [...(await Promise.all(selectedMetas.map(loadVocabList))).flat(), ...selectedCustomLists.flatMap((item) => item.words)];

      if (testWordsSource.length === 0) {
        showSnackbar(t("vocab.selectionRequired"), "error");
        return;
      }

      const snapshot = await readLocalWrongBook(clientId);
      existingWrongIdsRef.current = snapshot.records.map((record) => record.id);
      setSessionUndone(false);
      setTestWords(pickWords(testWordsSource, testMode, Number(testCount)));
      setCorrectWords([]);
      setIncorrectWords([]);
      setCurrentIndex(0);
      setAnswer("");
      setAnswerFeedback("");
      setPendingSlip(false);
      setAnswerOutcome(null);
      setSubmittingAnswer(false);
      setTestNo(`test-${nowStamp()}`);
      setTestSource(source);
      setScreen("testing");
    } catch {
      showSnackbar(!online ? t("vocab.offlineMissing") : t("vocab.loadError"), "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (previousScreen.current === screen) return;
    previousScreen.current = screen;
    window.scrollTo({ top: 0, behavior: "instant" });
    screenHeading.current?.focus({ preventScroll: true });
  }, [screen]);

  useEffect(() => {
    if (screen !== "testing" || answerOutcome || pendingSlip) return;
    const frame = window.requestAnimationFrame(() => answerInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [answerOutcome, currentIndex, pendingSlip, screen]);

  useEffect(() => {
    blankAnswerSpaceArmedRef.current = false;
  }, [currentIndex, screen]);

  async function finalizeAnswer(outcome: AnswerOutcome, resultMessage: string) {
    if (!currentWord || answerSubmissionRef.current) return;
    answerSubmissionRef.current = true;
    setSubmittingAnswer(true);
    let saveErrorMessage = "";
    const resultWord = toVocabWord(currentWord);
    const masteryRecordId = currentWord.wrongRecordId ?? wrongBookRecordId(currentWord);
    try {
      if (outcome === "correct") {
        setCorrectWords((current) => [...current, resultWord]);
        if (testSource === "wrongbook" || wrongBook?.records.some((record) => record.id === masteryRecordId)) {
          try {
            await recordMasteryResult(masteryRecordId, true);
            await refreshWrongBook();
          } catch {
            saveErrorMessage = t("vocab.masteryUpdateError", { message: resultMessage });
          }
        }
      } else {
        setIncorrectWords((current) => [...current, currentWord]);
        try {
          await addWrongWord(resultWord, testNo, batchName || undefined, currentWord.wrongRecordId);
          try {
            await recordMasteryResult(masteryRecordId, false);
          } catch {
            saveErrorMessage = t("vocab.masterySaveError", { message: resultMessage });
          }
          await refreshWrongBook();
        } catch {
          saveErrorMessage = t("vocab.wrongbookSaveError", { message: resultMessage });
        }
      }
      setAnswerFeedback(resultMessage);
      if (saveErrorMessage) showSnackbar(saveErrorMessage, "error");
      setAnswerOutcome(outcome);
      setPendingSlip(false);
    } finally {
      answerSubmissionRef.current = false;
      setSubmittingAnswer(false);
    }
  }

  async function submitAnswer(forced?: AnswerOutcome) {
    if (!currentWord || answerOutcome || answerSubmissionRef.current) return;
    const result =
      forced === "wrong"
        ? { correct: false, slip: false, message: t("vocab.answer.forcedWrong", { word: currentWord.word }) }
        : forced === "correct"
          ? { correct: true, slip: false, message: t("vocab.answer.forcedCorrect", { word: currentWord.word }) }
          : evaluateAnswer(answer, currentWord.word, { enableSlipDetection, allowMissingFirstLetter: showHint });
    const localizedResultMessage = forced === "wrong"
      ? t("vocab.answer.forcedWrong", { word: currentWord.word })
      : forced === "correct"
        ? t("vocab.answer.forcedCorrect", { word: currentWord.word })
        : result.slip
          ? t("vocab.answer.slip", { word: currentWord.word })
          : result.correct
            ? t("vocab.answer.correct")
            : t("vocab.answer.wrong", { word: currentWord.word });
    if (result.slip) {
      setAnswerFeedback(localizedResultMessage);
      setPendingSlip(true);
      return;
    }
    await finalizeAnswer(result.correct ? "correct" : "wrong", localizedResultMessage);
  }

  function goNextQuestion() {
    if (!answerOutcome) return;
    if (currentIndex + 1 >= testWords.length) {
      setAnswer("");
      setAnswerFeedback("");
      setPendingSlip(false);
      setAnswerOutcome(null);
      setScreen("result");
      return;
    }
    setCurrentIndex((index) => index + 1);
    setAnswer("");
    setAnswerFeedback("");
    setPendingSlip(false);
    setAnswerOutcome(null);
  }

  function finishTestEarly() {
    if (correctWords.length + incorrectWords.length === 0) {
      resetTest();
      return;
    }
    setScreen("result");
    setAnswer("");
    setAnswerFeedback("");
    setPendingSlip(false);
    setAnswerOutcome(null);
  }

  async function undoSessionWords() {
    if (resultActionRef.current || sessionUndone) return;
    resultActionRef.current = true;
    setResultBusy(true);
    try {
      const snapshot = await undoSessionNewWords(existingWrongIdsRef.current, testNo);
      setWrongBook(snapshot);
      await cleanupInactiveMasteryRecords(incorrectWords.map((word) => word.wrongRecordId ?? wrongBookRecordId(word)));
      setSessionUndone(true);
      showSnackbar(t("vocab.undo.success"));
    } catch {
      await refreshWrongBook();
      showSnackbar(t("vocab.undo.error"), "error");
    } finally {
      resultActionRef.current = false;
      setResultBusy(false);
    }
  }

  async function retryIncorrectWords() {
    if (resultActionRef.current || incorrectWords.length === 0) return;
    resultActionRef.current = true;
    setResultBusy(true);
    try {
      const snapshot = await readLocalWrongBook(clientId);
      existingWrongIdsRef.current = snapshot.records.map((record) => record.id);
      setSessionUndone(false);
      setTestWords(pickWords(incorrectWords, "all", incorrectWords.length));
      setCorrectWords([]);
      setIncorrectWords([]);
      setCurrentIndex(0);
      setAnswer("");
      setAnswerFeedback("");
      setPendingSlip(false);
      setAnswerOutcome(null);
      setTestNo(`test-${nowStamp()}`);
      setScreen("testing");
    } catch { showSnackbar(t("vocab.wrongbookLoadError"), "error"); }
    finally {
      resultActionRef.current = false;
      setResultBusy(false);
    }
  }

  async function removeWrongRecord(id: string) {
    let removedMasteryRecordIds: string[];
    try {
      removedMasteryRecordIds = await deleteWrongRecord(id);
    } catch {
      showSnackbar(t("vocab.wrongbookDeleteError"), "error");
      return;
    }

    await refreshWrongBook();
    try {
      await cleanupInactiveMasteryRecords(removedMasteryRecordIds);
    } catch {
      showSnackbar(t("vocab.masteryCleanupError"), "error");
    }
  }

  async function cleanupInactiveMasteryRecords(candidateIds: string[]) {
    if (candidateIds.length === 0) return;
    const latestSnapshot = await readLocalWrongBook(clientId);
    const activeIds = new Set(latestSnapshot.records.map((record) => record.id));
    const inactiveIds = new Set(candidateIds.filter((id) => !activeIds.has(id)));
    await Promise.all(Array.from(inactiveIds, deleteMasteryRecord));
    setMasteryById((current) => Object.fromEntries(
      Object.entries(current).filter(([id]) => !inactiveIds.has(id))
    ));
  }

  async function removeWrongBatch(testNo: string) {
    let removedRecordIds: string[];
    try {
      removedRecordIds = await deleteWrongBatch(testNo);
    } catch {
      showSnackbar(t("vocab.wrongbookDeleteError"), "error");
      return;
    }

    await refreshWrongBook();
    try {
      await cleanupInactiveMasteryRecords(removedRecordIds);
    } catch {
      showSnackbar(t("vocab.masteryCleanupError"), "error");
    }
  }

  function resetTest() {
    if (resultActionRef.current) return;
    setScreen("select");
    setTestWords([]);
    setCorrectWords([]);
    setIncorrectWords([]);
    setAnswerFeedback("");
    setPendingSlip(false);
    setAnswerOutcome(null);
    setSubmittingAnswer(false);
    answerSubmissionRef.current = false;
    setAnswer("");
    setCurrentIndex(0);
  }

  async function importWrongBook(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    await importWrongBookSnapshot(JSON.parse(await file.text()) as Partial<WrongBookSnapshot>);
    const refreshed = await refreshWrongBook();
    if (refreshed) showSnackbar(t("vocab.importSuccess"));
    event.target.value = "";
  }

  async function pullCloud() {
    if ((cloudSummary?.status !== "ready" && cloudSummary?.status !== "synced") || !online || sync.busy) return;
    setCloudAction("pull");
    try {
      await pullAndMergeWrongBook();
      const refreshed = await refreshWrongBook();

      if (refreshed) showSnackbar(t("user.wrongbookSync.pullSuccess"));
    } catch (error) {
      showSnackbar(t(syncErrorMessageKey(error), { code: syncErrorCode(error) }), "error");
    } finally {
      setCloudAction(null);
    }
  }

  async function overwriteCloud(expectedTarget?: string, expectedVersion?: string) {
    if ((cloudSummary?.status !== "ready" && cloudSummary?.status !== "synced") || !online || sync.busy) return;
    setCloudAction("overwrite");
    try {
      await overwriteCloudWrongBook(expectedTarget, expectedVersion);

      showSnackbar(t("user.wrongbookSync.overwriteSuccess"));
    } catch (error) {
      showSnackbar(t(syncErrorMessageKey(error), { code: syncErrorCode(error) }), "error");
    } finally {
      setCloudAction(null);
    }
  }

  function openOverwriteDialog() {
    setOverwriteTarget(getOverwriteTarget(cloudSummary));
    setOverwriteDialogOpen(true);
  }

  async function confirmOverwrite() {
    const expectedTarget = overwriteTarget;
    setOverwriteDialogOpen(false);
    if (!expectedTarget) {
      showSnackbar(t("user.wrongbookSync.targetChanged"), "error");
      return;
    }
    try {
      const currentSummary = await readWrongBookSyncSummary({ force: true });
      const currentTarget = getOverwriteTarget(currentSummary);
      if (currentTarget?.identity !== expectedTarget.identity) {
        showSnackbar(t("user.wrongbookSync.targetChanged"), "error");
        return;
      }
      if (currentTarget.version !== expectedTarget.version) {
        showSnackbar(t("user.wrongbookSync.conflict"), "error");
        return;
      }
      await overwriteCloud(expectedTarget.identity, expectedTarget.version);
    } catch (error) {
      showSnackbar(t(syncErrorMessageKey(error), { code: syncErrorCode(error) }), "error");
    }
  }

  async function mergeCloud() {
    if ((cloudSummary?.status !== "ready" && cloudSummary?.status !== "synced") || !online || sync.busy) return;
    setCloudAction("merge");
    try {
      await mergeUploadWrongBook();
      const refreshed = await refreshWrongBook();

      if (refreshed) showSnackbar(t("user.wrongbookSync.mergeSuccess"));
    } catch (error) {
      showSnackbar(t(syncErrorMessageKey(error), { code: syncErrorCode(error) }), "error");
    } finally {
      setCloudAction(null);
    }
  }

  async function preparePrintableVocabulary() {
    setLoading(true);
    clearSnackbar();
    try {
      if (selectedMetas.length > 0 && online) {
        await cacheSelectedUnits(false);
      }
      const selectedSources = [
        ...(await Promise.all(
          selectedMetas.map(async (meta) => ({
            title: meta.title,
            words: await loadVocabList(meta)
          }))
        )),
        ...selectedCustomLists.map((item) => ({ title: item.title, words: item.words }))
      ].filter((source) => source.words.length > 0);

      if (selectedSources.length === 0) {
        showSnackbar(t("vocab.printSelectionRequired"), "error");
        return;
      }
      sessionStorage.setItem(
        "henguren-v3-printable-vocab",
        JSON.stringify({
          createdAt: new Date().toISOString(),
          sources: selectedSources
        })
      );
      router.push(localizePath(locale, "/vocab/print") as Route);
    } catch {
      showSnackbar(!online ? t("vocab.printOfflineMissing") : t("vocab.printError"), "error");
    } finally {
      setLoading(false);
    }
  }

  if (screen === "testing") {
    return (
      <div className="vocab-practice stack">
        <div className="notes-progress stack">
          <div className="notes-progress-line">
            <div>
              <h1 className="notes-label">{t("vocab.testing")}</h1>
              <p className="notes-progress-position" aria-live="polite">
                {t("vocab.progress", { current: currentIndex + 1, total: testWords.length, source: displayVocabularyTitle(currentWord?.sourceTitle ?? currentWord?.sourceName ?? "—") })}
              </p>
            </div>
            <M3eButton variant="text" disabled={submittingAnswer} onClick={finishTestEarly}>{t("vocab.finish")}</M3eButton>
          </div>
          <NotesProgressIndicator label={t("vocab.progressAria")} max={testWords.length}
            value={currentIndex + Number(Boolean(answerOutcome))} finished={Boolean(answerOutcome) && currentIndex + 1 === testWords.length} />
        </div>
        <section className="md-card stack-lg" aria-label={t("vocab.questionAria")}>
          <div className="stack">
            {visibleDefinitionLanguages.includes("en") ? (
              <div>
                <h2 className="notes-label">{t("vocab.definition.en")}</h2>
                <p className="vocab-definition" lang="en">{currentWord?.en_definition.join("; ") || t("vocab.definition.enMissing")}</p>
              </div>
            ) : null}
            {visibleDefinitionLanguages.includes("zh") ? (
              <div>
                <h2 className="notes-label">{t("vocab.definition.zh")}</h2>
                <p className="vocab-definition" lang="zh">{currentWord?.zh_definition.join("；") || t("vocab.definition.zhMissing")}</p>
              </div>
            ) : null}
          </div>
          <div className="cluster vocab-answer">
            <TextField
              ref={answerInputRef}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="vocab-answer-field"
              label={t("vocab.answerInput")}
              prefix={showHint && currentWord ? currentWord.word[0] : undefined}
              supportingText={showHint && currentWord ? t("vocab.hint") + "：" + currentWord.word[0] : undefined}
              value={answer}
              readOnly={Boolean(answerOutcome) || pendingSlip || submittingAnswer}
              aria-readonly={Boolean(answerOutcome) || pendingSlip || submittingAnswer}
              onInput={(event) => {
                blankAnswerSpaceArmedRef.current = false;
                setAnswerFeedback("");
                setAnswer(valueFrom(event));
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || pendingSlip || submittingAnswer) return;
                if (answerOutcome) {
                  if (event.key === "Enter") goNextQuestion();
                  return;
                }
                if (!answer.trim()) {
                  if (event.key === " ") {
                    event.preventDefault();
                    if (event.repeat) return;
                    if (blankAnswerSpaceArmedRef.current) {
                      blankAnswerSpaceArmedRef.current = false;
                      void submitAnswer();
                    } else {
                      blankAnswerSpaceArmedRef.current = true;
                      setAnswerFeedback(t("vocab.answer.emptyConfirm"));
                    }
                    return;
                  }
                  blankAnswerSpaceArmedRef.current = false;
                  setAnswerFeedback("");
                  if (event.key === "Enter") event.preventDefault();
                  return;
                }
                blankAnswerSpaceArmedRef.current = false;
                if (event.key === "Enter") void submitAnswer();
              }}
            />
            {pendingSlip ? null : answerOutcome ? (
              <M3eButton variant="filled" onClick={goNextQuestion}>{t(currentIndex + 1 >= testWords.length ? "vocab.viewResults" : "vocab.nextQuestion")}</M3eButton>
            ) : (
              <M3eButton variant="filled" disabled={!answer.trim() || submittingAnswer || pendingSlip} onClick={() => void submitAnswer()}>{t("vocab.submit")}</M3eButton>
            )}
          </div>
          {answerFeedback ? (
            <div
              className="notes-feedback" data-needs-review={answerOutcome === "wrong" || pendingSlip ? "true" : undefined}
              role={answerOutcome === "wrong" ? "alert" : "status"}
              aria-live={answerOutcome === "wrong" ? "assertive" : "polite"}
              aria-atomic="true"
            >
              {answerFeedback}
            </div>
          ) : null}
          {pendingSlip ? (
            <div className="cluster">
              <M3eButton variant="outlined" disabled={submittingAnswer} onClick={() => void submitAnswer("correct")}>{t("vocab.markCorrect")}</M3eButton>
              <M3eButton variant="outlined" disabled={submittingAnswer} onClick={() => void submitAnswer("wrong")}>{t("vocab.markWrong")}</M3eButton>
            </div>
          ) : null}
        </section>
      </div>
    );
  }

  if (screen === "result") {
    const total = correctWords.length + incorrectWords.length;
    const rate = total === 0 ? 0 : Math.round((correctWords.length / total) * 100);
    return (
      <div className="stack vocab-results">
        <h1 className="notes-card-title" tabIndex={-1} ref={screenHeading}>{t("vocab.resultsAria")}</h1>
        <section className="md-grid vocab-metrics" aria-label={t("vocab.resultsAria")}>
          {[
            [t("vocab.rate"), `${rate}%`],
            [t("vocab.correct"), correctWords.length],
            [t("vocab.wrong"), incorrectWords.length]
          ].map(([title, value]) => (
            <article className="md-card vocab-result-metric" key={title}>
              <p className="helper-text">{title}</p>
              <div className="metric-value">{value}</div>
            </article>
          ))}
        </section>
        <div className="cluster">
          {incorrectWords.length ? (
            <M3eButton variant="filled" disabled={resultBusy} onClick={() => void retryIncorrectWords()}>{t("vocab.retryErrors")}</M3eButton>
          ) : null}
          <M3eButton variant={incorrectWords.length ? "tonal" : "filled"} disabled={resultBusy} onClick={resetTest}>{t("vocab.backSelection")}</M3eButton>
        </div>
        <section className="md-card stack" aria-label={t("vocab.incorrectAria")}>
          <div className="spread">
            <h2 className="notes-card-title">{t("vocab.incorrectTitle")}</h2>
            {incorrectWords.length ? (
              <div className="cluster">
                <M3eButton variant="text" onClick={() => downloadJson(`incorrect_${nowStamp()}.json`, { vocabulary: incorrectWords.map(toVocabWord) })}>{t("vocab.downloadErrors")}</M3eButton>
                <M3eButton variant="outlined" disabled={resultBusy || sessionUndone} onClick={() => void undoSessionWords()}>{t(sessionUndone ? "vocab.undo.done" : "vocab.undo.action")}</M3eButton>
              </div>
            ) : null}
          </div>
          {resultBusy ? <div className="cluster" role="status" aria-live="polite">
            <M3eLoadingIndicator aria-hidden="true" />
            <span className="helper-text">{t("vocab.resultProcessing")}</span>
          </div> : null}
          {incorrectWords.length === 0 ? <p className="helper-text">{t("vocab.noErrors")}</p> : null}
          {incorrectWords.map((word) => {
            const visibleLanguages = getVisibleDefinitionLanguages(word, definitionLanguages);
            return (
              <article className="md-card md-card--flat spread" key={`${word.sourceName}-${word.word}`}>
                <div>
                  <h3 className="card-title">{word.word}</h3>
                  {visibleLanguages.includes("en") ? <p className="helper-text">{t("vocab.definition.enPrefix", { definition: word.en_definition.join("; ") || t("vocab.definition.missing") })}</p> : null}
                  {visibleLanguages.includes("zh") ? <p className="helper-text">{t("vocab.definition.zhPrefix", { definition: word.zh_definition.join("；") || t("vocab.definition.missing") })}</p> : null}
                </div>
                <span className="badge badge--neutral">{displayVocabularyTitle(word.sourceTitle ?? word.sourceName ?? "—")}</span>
              </article>
            );
          })}
        </section>
      </div>
    );
  }

  if (screen === "wrongbook") {
    return (
      <div className="stack vocab-wrongbook">
        <section className="stack" aria-label={t("vocab.wrongbookInfoAria")}>
          <div className="spread">
            <h1 className="notes-card-title" tabIndex={-1} ref={screenHeading}>{t("vocab.wrongbook")}</h1>
            <M3eButton variant="outlined" disabled={selectionBusy} onClick={() => setScreen("select")}>{t("vocab.backTest")}</M3eButton>
          </div>
          <p className="helper-text">{t("vocab.wrongbookDescription")}</p>
        </section>
        <section className="md-card stack" aria-label={t("vocab.recordsAria")}>
          <div className="spread">
            <h2 className="section-title">{t("vocab.records")}</h2>
            <div className="cluster">
              <M3eButton variant="outlined" onClick={() => wrongBook && downloadJson(`wrongbook_${nowStamp()}.json`, wrongBook)}>{t("vocab.export")}</M3eButton>
              <M3eButton variant="outlined" onClick={() => importWrongBookRef.current?.click()}>{t("vocab.import")}</M3eButton>
              <input ref={importWrongBookRef} className="hidden-input" type="file" accept=".json" onChange={(event) => void importWrongBook(event)} />
            </div>
          </div>
          <NotesModeGroup<WrongBookView> label="vocab.view" value={wrongBookView} onChange={setWrongBookView}
            options={[["words", "vocab.view.words"], ["batches", "vocab.view.batches"]]} />
          {wrongBookView === "words" ? (
            <div className="wrongbook-filters">
              <div className="wrongbook-filter-row">
                <TextField hideSubscript type="search" label={t("vocab.search")} value={wrongBookSearch} onInput={(event) => setWrongBookSearch(valueFrom(event))} />
                <SelectField hideSubscript variant="outlined" label={t("vocab.source")} value={wrongBookSource} onInput={(event) => setWrongBookSource(valueFrom(event))}>
                  <M3eOption value="all">{t("vocab.allSources")}</M3eOption>
                  {wrongBookSources.map((source) => (
                    <M3eOption key={source} value={source}>{displayVocabularyTitle(source)}</M3eOption>
                  ))}
                </SelectField>
              </div>
              <div className="spread">
                <div className="filter-section">
                  <span className="notes-label">{t("vocab.mastery")}</span>
                  <NotesModeGroup<MasteryFilter> label="vocab.mastery" value={masteryFilter}
                    onChange={setMasteryFilter} options={masteryFilterOptions} />
                </div>
                {filteredWrongRecords.length ? (
                  <div className="cluster vocab-selection-actions">
                    {selectionBusy ? selectionActionStatus : null}
                    <M3eButton variant="filled" disabled={selectionBusy || invalidCount} onClick={() => void startTest("wrongbook")}>
                      {t("vocab.reviewFiltered")}
                    </M3eButton>
                  </div>
                ) : null}
              </div>
              {invalidCount ? <p role="status">{t("vocab.reviewCountInvalid")}</p> : null}
            </div>
          ) : null}
          {!wrongBookLength && wrongBook ? <p role="status" className="helper-text">
            {t(wrongBookView === "batches" ? "vocab.noBatches" : wrongRecords.length ? "vocab.noMatch" : "vocab.emptyWrongbook")}
          </p> : null}
          <div className="stack">
            {wrongBookView === "words"
              ? filteredWrongRecords.slice(pageStart, pageStart + pagination.pageSize).map((record) => (
                  <article className="md-card md-card--flat spread" key={record.id}>
                    <div>
                      <h3 className="card-title">{record.word}</h3>
                      <div className="record-chip-row" aria-label={t("vocab.recordAria", { word: record.word })}>
                        <span className="info-chip">{t("vocab.recordSource", { source: displayVocabularyTitle(record.sourceTitle ?? record.sourceName) })}</span>
                        <span className="info-chip info-chip--strong">{t("vocab.wrongCount", { count: record.wrongCount })}</span>
                        <span className="info-chip info-chip--strong">{t(masteryMessageKey(masteryById[record.id]))}</span>
                        <span className="info-chip">{isMasteryDue(masteryById[record.id]) ? t("vocab.review.now") : t("vocab.review.next", { date: new Date(masteryById[record.id]!.nextReviewAt).toLocaleDateString(locale) })}</span>
                      </div>
                    </div>
                    <M3eButton variant="outlined" onClick={() => void removeWrongRecord(record.id)} aria-label={t("vocab.deleteWordAria", { word: record.word })}>
                      {t("vocab.delete")}
                    </M3eButton>
                  </article>
                ))
              : wrongBookBatches.slice(pageStart, pageStart + pagination.pageSize).map((batch) => (
                  <article className="md-card md-card--flat spread" key={batch.testNo}>
                    <div>
                      <h3 className="card-title">{batch.batchName || batch.testNo}</h3>
                      <p className="helper-text">
                        {t("vocab.batchCount", { date: batch.createdAt, count: batch.syncedCount })}
                      </p>
                    </div>
                    <M3eButton variant="outlined" onClick={() => void removeWrongBatch(batch.testNo)} aria-label={t("vocab.deleteBatchAria", { batch: batch.testNo })}>
                      {t("vocab.delete")}
                    </M3eButton>
                  </article>
                ))}
          </div>
          {wrongBookLength > 0 ? (
            <WrongBookPaginator
              length={wrongBookLength}
              pageIndex={pageIndex}
              pageSize={pagination.pageSize}
              onPage={(pageIndex, pageSize) => setPagination({ key: paginationKey, pageIndex, pageSize })}
            />
          ) : null}
        </section>
        <section className="md-card spread" aria-label={t("vocab.cloudAria")}>
          <div>
            <h2 className="section-title">{t("vocab.cloudTitle")}</h2>
            <p className="helper-text">{t("vocab.cloudDescription")}</p>
            <span className="sync-status-chip" data-status={cloudAction || sync.busy ? "syncing" : sync.status === "idle" ? cloudSummary?.status ?? "signed-out" : sync.status}>
              <MaterialIcon name={cloudAction ? cloudActionIcon[cloudAction] : cloudSyncIcon(cloudSummary, sync.busy)} />
              <span>{cloudAction
                ? t(cloudActionLabel[cloudAction])
                : sync.status === "pending"
                  ? t("sync.pending")
                  : sync.status === "syncing"
                    ? t("sync.syncing")
                    : sync.status === "synced"
                      ? t("sync.synced")
                      : cloudSummary
                  ? t(cloudSyncMessageKey(cloudSummary), {
                      localCount: cloudSummary.localCount,
                      cloudCount: cloudSummary.cloudCount ?? 0,
                      localMasteryCount: cloudSummary.localMasteryCount ?? 0,
                      cloudMasteryCount: cloudSummary.cloudMasteryCount ?? 0
                    })
                  : t("user.wrongbookSync.loading")}</span>
            </span>
            <p className="helper-text">{t("user.wrongbookSync.masteryMergeNote")}</p>
            <LearningAutoSyncControls />
          </div>
          <div className="cluster">
            <M3eButton variant="outlined" disabled={!online || (cloudSummary?.status !== "ready" && cloudSummary?.status !== "synced") || Boolean(cloudAction) || sync.busy} onClick={() => void pullCloud()}>{t("vocab.cloudPull")}</M3eButton>
            <M3eButton variant="outlined" disabled={!online || (cloudSummary?.status !== "ready" && cloudSummary?.status !== "synced") || Boolean(cloudAction) || sync.busy} onClick={openOverwriteDialog}>{t("vocab.cloudOverwrite")}</M3eButton>
            <M3eButton disabled={!online || (cloudSummary?.status !== "ready" && cloudSummary?.status !== "synced") || Boolean(cloudAction) || sync.busy} onClick={() => void mergeCloud()}>{t("vocab.cloudMerge")}</M3eButton>
          </div>
        </section>
        <M3eDialog open={overwriteDialogOpen} onClosed={() => setOverwriteDialogOpen(false)} onCancel={() => setOverwriteDialogOpen(false)}>
          <div slot="header">{t("user.wrongbookSync.overwriteConfirmTitle")}</div>
          <div className="stack">
            <p>{t("user.wrongbookSync.overwriteConfirm", {
              target: overwriteTarget?.source === "custom"
                ? `${t("user.wrongbookSync.customTarget")}: ${overwriteTarget.profileId}`
                : overwriteTarget?.name ?? t("user.wrongbookSync.unknownTarget")
            })}</p>
            <p className="helper-text">{t("user.wrongbookSync.overwriteScope")}</p>
          </div>
          <div slot="actions">
            <M3eButton variant="text" onClick={() => setOverwriteDialogOpen(false)}>{t("common.cancel")}</M3eButton>
            <M3eButton variant="text" onClick={() => void confirmOverwrite()}>{t("user.wrongbookSync.overwriteConfirmAction")}</M3eButton>
          </div>
        </M3eDialog>
      </div>
    );
  }

  return (
    <>
      <PageHeader current="nav.vocab" title="nav.vocab" description="page.vocab.description" action={
        <M3eButton variant="tonal" disabled={selectionBusy} onClick={() => setScreen("wrongbook")}>{t("vocab.openWrongbook")}</M3eButton>
      } />
      <div className="vocab-setup">
        <section className="md-card stack" aria-label={t("vocab.selectionAria")}>
          <div className="vocab-intro">
            <h2 className="notes-card-title" tabIndex={-1} ref={screenHeading}>{t("vocab.selectionTitle")}</h2>
            <p className="helper-text">{t("vocab.selectionDescription")}</p>
          </div>
          <div inert={selectionBusy}>
            {books.map((book) => {
              const units = list.filter((item) => getBookCode(item.name) === book.code);
              const allSelected = units.every((unit) => selectedUnits.includes(unit.name));
              return (
                <section className="vocab-book" key={book.code} aria-labelledby={`${book.code}-title`}>
                  <h3 className="card-title" id={`${book.code}-title`}>{displayVocabularyTitle(book.title)}</h3>
                  <div className="unit-row">
                    {units.map((unit) => (
                      <M3eFilterChip
                        key={unit.name}
                        selected={selectedUnits.includes(unit.name)}
                        role="checkbox"
                        aria-checked={selectedUnits.includes(unit.name) ? "true" : "false"}
                        onInput={() => setSelectedUnits((current) => toggleValue(current, unit.name))}
                      >
                        Unit {unit.name.slice(-1)}
                      </M3eFilterChip>
                    ))}
                  </div>
                  <M3eButton variant="text" onClick={() => toggleBook(book.code)}>{t(allSelected ? "vocab.clearBook" : "vocab.selectAll")}</M3eButton>
                </section>
              );
            })}
            <section className="vocab-custom stack" aria-label={t("vocab.customAria")}>
              <div className="spread">
                <h3 className="card-title">{t("vocab.customTitle")}</h3>
                <M3eButton variant="text" onClick={() => customListRef.current?.click()}>{t("vocab.upload")}</M3eButton>
                <input ref={customListRef} className="hidden-input" type="file" accept=".json" multiple onChange={(event) => void uploadCustomList(event)} />
              </div>
              <div className="unit-grid">
                {visibleCustomLists.map((item) => (
                  <M3eFilterChip
                    key={item.name}
                    title={item.title}
                    selected={selectedUploadedIds.includes(item.name)}
                    role="checkbox"
                    aria-checked={selectedUploadedIds.includes(item.name) ? "true" : "false"}
                    onInput={() => setSelectedUploadedIds((current) => toggleValue(current, item.name))}
                  >
                    {displayVocabularyTitle(item.title)}
                  </M3eFilterChip>
                ))}
                {customOverflowCount > 0 ? (
                  <M3eButton
                    className="more-chip"
                    variant="outlined"
                    data-state={hiddenCustomSelectionState}
                    type="button"
                    aria-label={t("vocab.moreAria", { selection: hiddenCustomSelectionText })}
                    onClick={openCustomListDialog}
                  >
                    <span slot="icon" className="more-chip__icon" aria-hidden="true">{hiddenCustomSelectionIcon}</span>
                    <span>{t("vocab.more", { count: customOverflowCount })}</span>
                  </M3eButton>
                ) : null}
              </div>
              {uploadedLists.length === 0 ? <p className="helper-text">{t("vocab.noUploads")}</p> : null}
            </section>
          </div>
          <div className="cluster">
            <span className={online ? "badge badge--neutral" : "badge badge--error"}>{t(online ? "vocab.online" : "vocab.offline")}</span>
            <M3eButton variant="outlined" disabled={!online || selectionBusy || !selectedMetas.length} onClick={() => void cacheSelectedUnits()}>
              {t(cacheBusy ? "vocab.caching" : "vocab.cacheSelected")}
            </M3eButton>
            <M3eButton variant="outlined" disabled={selectionBusy || !hasSelection} onClick={() => void preparePrintableVocabulary()}>
              {t("vocab.createPrint")}
            </M3eButton>
          </div>
        </section>

        <section className="md-card stack vocab-config" aria-label={t("vocab.settingsAria")}>
          <h2 className="notes-card-title">{t("vocab.settingsTitle")}</h2>
          <div className="quiz-settings-grid" inert={selectionBusy}>
            <SelectField hideSubscript variant="outlined" label={t("vocab.mode")} value={testMode}
              onInput={(event) => setTestMode(valueFrom(event) === "custom" ? "custom" : "all")}>
              <M3eOption value="all">{t("vocab.filter.all")}</M3eOption>
              <M3eOption value="custom">{t("vocab.mode.custom")}</M3eOption>
            </SelectField>
            {testMode === "custom" ? (
              <TextField className="vocab-count" type="number" label={t("vocab.testCount")} value={testCount} min={1}
                error={invalidCount} supportingText={invalidCount ? t("vocab.countInvalid") : undefined}
                hideSubscript={!invalidCount} onInput={(event) => setTestCount(valueFrom(event))} />
            ) : null}
            <TextField className="vocab-batch" hideSubscript label={t("vocab.batchName")} value={batchName} onInput={(event) => setBatchName(valueFrom(event))} />
            <div className="vocab-language">
              <span className="notes-label">{t("vocab.definitionLanguage")}</span>
              <NotesModeGroup<DefinitionLanguageMode> size="medium" label="vocab.definitionLanguageAria"
                value={definitionLanguageMode} onChange={selectDefinitionLanguageMode}
                options={[["all", "vocab.filter.all"], ["zh", "vocab.language.zhOnly"], ["en", "vocab.language.enOnly"]]} />
            </div>
            <div className="vocab-switches">
              <label className="switch-field">
                <span>{t("vocab.hint")}</span>
                <M3eSwitch aria-label={t("vocab.hint")} checked={showHint} onInput={(event) => setShowHint(checkedFrom(event))} />
              </label>
              <label className="switch-field">
                <span>{t("vocab.slip")}</span>
                <M3eSwitch aria-label={t("vocab.slip")} checked={enableSlipDetection} onInput={(event) => setEnableSlipDetection(checkedFrom(event))} />
              </label>
            </div>
          </div>
          <div className="vocab-summary stack">
            <div className="helper-text" role="status" aria-atomic="true">
              {!hasSelection ? t("vocab.selectionCacheHint") : null}
              {selectedMetas.length ? <p>{t("vocab.selectionSummary", { selected: selectedMetas.length, cached: cachedUnitCount, missing: missingUnitCount })}</p> : null}
              {selectedCustomLists.length ? <p>{t("vocab.customSummary", { count: selectedCustomLists.length })}</p> : null}
            </div>
            {selectionBusy ? selectionActionStatus : null}
            <M3eButton size="medium" variant="filled" disabled={selectionBusy || !hasSelection || invalidCount} onClick={() => void startTest()}>
              {t("vocab.start")}
            </M3eButton>
          </div>
        </section>
      </div>

      <M3eDialog open={customListDialogOpen} onClosed={closeCustomListDialog} onCancel={closeCustomListDialog}>
        <div slot="header">{t("vocab.customTitle")}</div>
        <div className="custom-list-dialog">
          {uploadedLists.map((item) => (
            <M3eFilterChip
              key={item.name}
              selected={selectedUploadedIds.includes(item.name)}
              role="checkbox"
              aria-checked={(selectedUploadedIds.includes(item.name)) ? "true" : "false"}
              onInput={() => setSelectedUploadedIds((current) => toggleValue(current, item.name))}
            >
              {displayVocabularyTitle(item.title)}
            </M3eFilterChip>
          ))}
        </div>
        <div slot="actions">
          <M3eButton variant="text" onClick={closeCustomListDialog}>{t("vocab.customDone")}</M3eButton>
        </div>
      </M3eDialog>
    </>
  );
}
