"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_UI_LANG, DICTIONARIES, findUiLang, type Dictionary, type UiLang } from "./i18n";
import { UI_KEY } from "./ui-boot";

/** Шрифты на выбор. Файлы подключены в src/app/fonts.ts и скачиваются, только если шрифт выбран. */
export const FONTS = {
  system: "var(--font-sans)",
  inter: "var(--font-inter), var(--font-sans)",
  nunito: "var(--font-nunito), var(--font-sans)",
  serif: "var(--font-noto-serif), Georgia, serif",
  mono: "var(--font-jetbrains), monospace",
} as const;
export type FontId = keyof typeof FONTS;
export const FONT_IDS = Object.keys(FONTS) as FontId[];

export type FontArea = "original" | "translation" | "interface";
export type FontChoice = { font: FontId; size: number };

/** Размеры в пикселях. Предел интерфейса меньше: иначе кнопки не помещаются на телефоне. */
export const SIZE_LIMITS: Record<FontArea, { min: number; max: number }> = {
  original: { min: 12, max: 36 },
  translation: { min: 12, max: 36 },
  interface: { min: 12, max: 22 },
};
export const SIZE_STEP = 2;

export type UiSettings = { lang: UiLang; fonts: Record<FontArea, FontChoice> };

export const DEFAULT_FONTS: UiSettings["fonts"] = {
  original: { font: "system", size: 16 },
  translation: { font: "system", size: 18 },
  interface: { font: "system", size: 16 },
};
const DEFAULTS: UiSettings = { lang: DEFAULT_UI_LANG, fonts: DEFAULT_FONTS };

function readFont(raw: unknown, area: FontArea): FontChoice {
  const value = (raw ?? {}) as Partial<FontChoice>;
  const { min, max } = SIZE_LIMITS[area];
  const size = Number(value.size);
  return {
    font: FONT_IDS.find((id) => id === value.font) ?? DEFAULT_FONTS[area].font,
    size: value.size !== undefined && Number.isFinite(size) ? Math.min(max, Math.max(min, size)) : DEFAULT_FONTS[area].size,
  };
}

function parse(text: string | null): UiSettings {
  try {
    const raw = JSON.parse(text || "{}") as { lang?: unknown; fonts?: Partial<Record<FontArea, unknown>> };
    return {
      lang: findUiLang(raw.lang),
      fonts: {
        original: readFont(raw.fonts?.original, "original"),
        translation: readFont(raw.fonts?.translation, "translation"),
        interface: readFont(raw.fonts?.interface, "interface"),
      },
    };
  } catch {
    return DEFAULTS;
  }
}

let current: UiSettings | null = null;
const listeners = new Set<() => void>();

export function getUiSettings(): UiSettings {
  if (!current) {
    try {
      current = parse(localStorage.getItem(UI_KEY));
    } catch {
      current = DEFAULTS; // localStorage недоступен (приватный режим)
    }
  }
  return current;
}

/** Язык и шрифт интерфейса действуют на всю страницу. То же до загрузки React делает UI_BOOT_SCRIPT. */
function applyToPage({ lang, fonts }: UiSettings) {
  const root = document.documentElement;
  root.lang = lang;
  root.style.setProperty("--ui-font", FONTS[fonts.interface.font]);
  root.style.setProperty("--ui-scale", String(fonts.interface.size / 16));
}

export function setUiSettings(next: UiSettings) {
  current = next;
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({ ...next, interfaceFont: FONTS[next.fonts.interface.font] }));
  } catch {}
  applyToPage(next);
  listeners.forEach((notify) => notify());
}

function onStorage(e: StorageEvent) {
  if (e.key !== UI_KEY && e.key !== null) return;
  current = parse(e.newValue);
  applyToPage(current);
  listeners.forEach((notify) => notify());
}

function subscribe(callback: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("storage", onStorage);
    applyToPage(getUiSettings()); // проверенные значения вместо сырых из UI_BOOT_SCRIPT
  }
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function useUiSettings(): UiSettings {
  return useSyncExternalStore(subscribe, getUiSettings, () => DEFAULTS);
}

/** Тексты на языке интерфейса для компонентов. */
export function useT(): Dictionary {
  return DICTIONARIES[useUiSettings().lang];
}

/** Те же тексты для обработчиков событий: всегда текущий язык. */
export function currentT(): Dictionary {
  return DICTIONARIES[getUiSettings().lang];
}
