"use client";

import { useCallback } from "react";
import { useUIStore } from "@/lib/store/uiStore";
import { pickText, type Locale } from "@/lib/i18n";

export function useLocale() {
  const locale = useUIStore((s) => s.locale);
  const setLocale = useUIStore((s) => s.setLocale);
  const t = useCallback((zh: string, en: string) => pickText(locale, zh, en), [locale]);
  const toggleLocale = useCallback(
    () => setLocale(locale === "zh-CN" ? "en-US" : "zh-CN"),
    [locale, setLocale]
  );
  return { locale, setLocale, toggleLocale, t };
}

export type { Locale };
