import { ru } from "./i18n/ru";
import { en } from "./i18n/en";
import { uk } from "./i18n/uk";
import { fi } from "./i18n/fi";

/** Языки интерфейса. Язык перевода выбирается отдельно (src/lib/languages.ts). */
export const UI_LANGUAGES = [
  { code: "ru", label: "Русский" },
  { code: "en", label: "English" },
  { code: "uk", label: "Українська" },
  { code: "fi", label: "Suomi" },
] as const;

export type UiLang = (typeof UI_LANGUAGES)[number]["code"];
export const DEFAULT_UI_LANG: UiLang = "ru";

export const DICTIONARIES = { ru, en, uk, fi };

export function findUiLang(code: unknown): UiLang {
  return UI_LANGUAGES.find((l) => l.code === code)?.code ?? DEFAULT_UI_LANG;
}

export type { ApiErrorCode, Dictionary } from "./i18n/ru";
