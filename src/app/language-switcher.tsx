"use client";

import { findUiLang, UI_LANGUAGES } from "@/lib/i18n";
import { setUiSettings, useT, useUiSettings } from "@/lib/ui-settings";

/** Выбор языка интерфейса. */
export function LanguageSwitcher({ className }: { className: string }) {
  const t = useT();
  const ui = useUiSettings();
  return (
    <select
      aria-label={t.interfaceLanguage}
      className={className}
      value={ui.lang}
      onChange={(e) => setUiSettings({ ...ui, lang: findUiLang(e.target.value) })}
    >
      {UI_LANGUAGES.map((l) => (
        <option key={l.code} value={l.code} lang={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  );
}
