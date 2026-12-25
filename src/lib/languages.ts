/** Языки, на которые можно переводить речь (распознаётся финская). */
export const TARGET_LANGUAGES = [
  { code: "ru", label: "Русский", short: "RU", english: "Russian" },
  { code: "en", label: "English", short: "EN", english: "English" },
  { code: "uk", label: "Українська", short: "UK", english: "Ukrainian" },
  { code: "sv", label: "Svenska", short: "SV", english: "Swedish" },
  { code: "et", label: "Eesti", short: "ET", english: "Estonian" },
  { code: "de", label: "Deutsch", short: "DE", english: "German" },
  { code: "fr", label: "Français", short: "FR", english: "French" },
  { code: "es", label: "Español", short: "ES", english: "Spanish" },
  { code: "pl", label: "Polski", short: "PL", english: "Polish" },
  { code: "tr", label: "Türkçe", short: "TR", english: "Turkish" },
  { code: "ar", label: "العربية", short: "AR", english: "Arabic" },
  { code: "zh", label: "中文", short: "ZH", english: "Simplified Chinese" },
] as const;

export type TargetLanguage = (typeof TARGET_LANGUAGES)[number];
export type TargetCode = TargetLanguage["code"];

export const DEFAULT_TARGET: TargetCode = "ru";

export function findLanguage(code: string | null | undefined): TargetLanguage {
  return TARGET_LANGUAGES.find((l) => l.code === code) ?? TARGET_LANGUAGES[0];
}
