"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { formatMessage, resolveLocale, systemLocale, translate, type Locale, type LocalePreference, type MessageKey } from "./core.ts";

export { formatMessage, resolveLocale, systemLocale, translate };
export type { Locale, LocalePreference, MessageKey };

const STORAGE_KEY = "sonara-locale";

export function readLocalePreference(): LocalePreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "ru" || raw === "en" || raw === "system") return raw;
  } catch {
    /* ignore */
  }
  return "system";
}

type I18nValue = {
  locale: Locale;
  preference: LocalePreference;
  setPreference: (pref: LocalePreference) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [preference, setPrefState] = useState<LocalePreference>("system");
  const [locale, setLocale] = useState<Locale>("ru");

  useEffect(() => {
    const pref = readLocalePreference();
    setPrefState(pref);
    setLocale(resolveLocale(pref));
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") document.documentElement.lang = locale;
  }, [locale]);

  const setPreference = useCallback((pref: LocalePreference) => {
    setPrefState(pref);
    setLocale(resolveLocale(pref));
    try {
      localStorage.setItem(STORAGE_KEY, pref);
    } catch {
      /* ignore */
    }
  }, []);

  const t = useCallback(
    (key: MessageKey, vars?: Record<string, string | number>) => translate(locale, key, vars),
    [locale],
  );

  const value = useMemo(() => ({ locale, preference, setPreference, t }), [locale, preference, setPreference, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: "ru",
      preference: "system",
      setPreference: () => undefined,
      t: (key, vars) => translate("ru", key, vars),
    };
  }
  return ctx;
}
