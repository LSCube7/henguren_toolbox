"use client";

import { PageHeader } from "@/app/components/PageHeader";
import { useI18n } from "@/app/i18n/AppI18nProvider";
import type { MessageKey } from "@/i18n/config";

const entries: Array<{
  title: string;
  label: MessageKey;
  groups: Array<{ title: MessageKey; items: MessageKey[] }>;
}> = [
  {
    title: "v3.3.0",
    label: "changelog.release330Label",
    groups: [
      { title: "changelog.learning", items: ["changelog.item.38", "changelog.item.39"] },
      { title: "changelog.sync", items: ["changelog.item.40"] },
      { title: "changelog.experience", items: ["changelog.item.41"] }
    ]
  },
  {
    title: "v3.2.2",
    label: "changelog.release322Label",
    groups: [
      { title: "changelog.experience", items: ["changelog.item.32", "changelog.item.34"] },
      { title: "changelog.sync", items: ["changelog.item.33"] }
    ]
  },
  {
    title: "v3.2.1",
    label: "changelog.release321Label",
    groups: [
      { title: "changelog.learning", items: ["changelog.item.36"] },
      { title: "changelog.experience", items: ["changelog.item.37"] }
    ]
  },
  {
    title: "v3.2.0",
    label: "changelog.release320Label",
    groups: [
      { title: "changelog.experience", items: ["changelog.item.26", "changelog.item.27"] },
      { title: "changelog.learning", items: ["changelog.item.28"] },
      { title: "changelog.sync", items: ["changelog.item.29", "changelog.item.30", "changelog.item.31"] }
    ]
  },
  {
    title: "v3.1.0",
    label: "changelog.release310Label",
    groups: [
      { title: "changelog.experience", items: ["changelog.item.16", "changelog.item.17", "changelog.item.18"] },
      { title: "changelog.learning", items: ["changelog.item.19", "changelog.item.20"] },
      { title: "changelog.sync", items: ["changelog.item.21", "changelog.item.22", "changelog.item.23"] },
      { title: "changelog.compliance", items: ["changelog.item.24", "changelog.item.25"] }
    ]
  },
  {
    title: "v3.0.0",
    label: "changelog.releaseLabel",
    groups: [
      { title: "changelog.experience", items: ["changelog.item.1", "changelog.item.2", "changelog.item.3", "changelog.item.4"] },
      { title: "changelog.learning", items: ["changelog.item.5", "changelog.item.6", "changelog.item.7", "changelog.item.8"] },
      { title: "changelog.sync", items: ["changelog.item.9", "changelog.item.10", "changelog.item.11", "changelog.item.12"] },
      { title: "changelog.compliance", items: ["changelog.item.13", "changelog.item.14", "changelog.item.15"] }
    ]
  }
];

export default function ChangelogPage() {
  const { t } = useI18n();
  return (
    <div className="stack-lg">
      <PageHeader current="nav.changelog" title="nav.changelog" description="changelog.description" />
      <section className="stack" aria-label={t("changelog.listAria")}>
        {entries.map((entry) => (
          <article className="md-card stack" key={entry.title}>
            <div className="spread">
              <div>
                <p className="helper-text">{t(entry.label)}</p>
                <h2 className="section-title">{entry.title}</h2>
              </div>
              <span className="badge">{t(entry === entries[0] ? "changelog.current" : "changelog.note")}</span>
            </div>
            {entry.groups.map((group) => (
              <section className="stack" key={group.title}>
                <h3 className="card-title">{t(group.title)}</h3>
                <ul className="clean-list">
                  {group.items.map((item) => <li key={item}>{t(item)}</li>)}
                </ul>
              </section>
            ))}
          </article>
        ))}
      </section>
    </div>
  );
}
