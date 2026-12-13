"use client";

import type { ReactNode } from "react";
import { useI18n } from "../i18n/AppI18nProvider";
import type { MessageKey } from "@/i18n/config";

export function PageHeader({ current, title, description, action }: {
  current: MessageKey; title: MessageKey; description: MessageKey; action?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <header className="page-header">
      <div className="breadcrumb" aria-label={t("breadcrumb.aria")}>
        <span>{t("app.name")}</span>
        <span aria-hidden="true">/</span>
        <span>{t(current)}</span>
      </div>
      {action ? <div className="spread">
        <h1 className="page-title">{t(title)}</h1>
        {action}
      </div> : <h1 className="page-title">{t(title)}</h1>}
      <p className="page-description">{t(description)}</p>
    </header>
  );
}
