"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { M3eButton } from "@m3e/react/button";
import type { Route } from "next";
import type { ReactNode } from "react";
import { localizePath } from "@/lib/localized-routing";
import { useI18n } from "@/app/i18n/AppI18nProvider";

export function NotesLink({ path, children }: { path: string; children: ReactNode }) {
  const { locale } = useI18n();
  const href = localizePath(locale, path) as Route;
  return (
    <Link href={href} onNavigate={(event) => {
      if (navigator.onLine) return;
      // The service worker caches the document for offline navigation.
      event.preventDefault();
      window.location.assign(href);
    }}>
      {children}
    </Link>
  );
}

export function NotesNavButton({ path, variant = "text", children }: {
  path: string;
  variant?: "text" | "tonal";
  children: ReactNode;
}) {
  const { locale } = useI18n();
  const router = useRouter();
  const href = localizePath(locale, path) as Route;
  return (
    <M3eButton variant={variant} href={href} onClick={(event) => {
      if (event.defaultPrevented || !(event instanceof MouseEvent) || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !navigator.onLine) return;
      event.preventDefault();
      router.push(href);
    }}>
      {children}
    </M3eButton>
  );
}
