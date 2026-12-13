import { useI18n } from "@/app/i18n/AppI18nProvider";
import type { Progress } from "@/lib/client-english-packs";
import { NotesProgressIndicator } from "../notes/NotesProgressIndicator";

export function Download({ progress }: { progress: Progress | null }) {
  const { t } = useI18n();
  if (!progress) return <p role="status" className="helper-text">{t("notes.preparing")}</p>;
  const percent = Math.floor(100 * progress.received / progress.total);
  return <div className="notes-download english-download">
    <span role="status">{t(percent===100 ? "notes.verifying" : "notes.downloading")}</span>
    <span aria-hidden="true">{percent}%</span>
    <NotesProgressIndicator live label={t("notes.downloading")} max={progress.total}
      value={progress.received} finished={false} />
  </div>;
}
