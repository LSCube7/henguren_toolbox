"use client";

import type { MessageKey } from "@/i18n/config";
import { useI18n } from "../i18n/AppI18nProvider";

export function SettingsSection({
  title,
  description,
  nested = false,
  control
}: {
  title: MessageKey;
  description?: MessageKey;
  nested?: boolean;
  control: React.ReactNode;
}) {
  const { t } = useI18n();
  const Heading = nested ? "h3" : "h2";
  return (
    <section className="settings-group-section settings-row" aria-labelledby={`${title}-setting`}>
      <div className="stack">
        <Heading className={nested ? "card-title" : "section-title"} id={`${title}-setting`}>
          {t(title)}
        </Heading>
        {description ? <p className="helper-text">{t(description)}</p> : null}
      </div>
      <div>{control}</div>
    </section>
  );
}
