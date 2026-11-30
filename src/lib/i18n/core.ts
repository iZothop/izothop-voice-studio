import { messages, type Locale, type MessageKey } from "./messages.ts";

export type LocalePreference = "system" | Locale;

export function systemLocale(lang = typeof navigator !== "undefined" ? navigator.language : "ru"): Locale {
  return lang.toLowerCase().startsWith("ru") ? "ru" : "en";
}

export function resolveLocale(pref: LocalePreference, lang?: string): Locale {
  return pref === "system" ? systemLocale(lang) : pref;
}

export function formatMessage(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : `{${k}}`));
}

export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  const table = messages[locale] ?? messages.ru;
  const text = table[key] ?? messages.ru[key] ?? String(key);
  return formatMessage(text, vars);
}

export type { Locale, MessageKey };
