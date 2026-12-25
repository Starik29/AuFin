"use client";

import {
  DEFAULT_FONTS,
  FONT_IDS,
  FONTS,
  setUiSettings,
  SIZE_LIMITS,
  SIZE_STEP,
  useT,
  useUiSettings,
  type FontArea,
  type FontChoice,
  type FontId,
} from "@/lib/ui-settings";

const stepButton =
  "h-9 w-9 rounded-lg border border-zinc-300 text-lg leading-none disabled:opacity-40 dark:border-zinc-700";

/** Шрифт и размер отдельно для оригинала, перевода и интерфейса. */
export function FontSettings() {
  const t = useT();
  const ui = useUiSettings();
  const areas: { area: FontArea; title: string }[] = [
    { area: "original", title: t.settings.fontOriginal },
    { area: "translation", title: t.settings.fontTranslation },
    { area: "interface", title: t.settings.fontInterface },
  ];

  function change(area: FontArea, part: Partial<FontChoice>) {
    setUiSettings({ ...ui, fonts: { ...ui.fonts, [area]: { ...ui.fonts[area], ...part } } });
  }

  return (
    <section aria-labelledby="fonts-title" className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <h3 id="fonts-title" className="font-semibold">
        {t.settings.fonts}
      </h3>
      {areas.map(({ area, title }) => {
        const { font, size } = ui.fonts[area];
        const { min, max } = SIZE_LIMITS[area];
        return (
          <div key={area} role="group" aria-label={title} className="py-3">
            <p className="mb-1.5">{title}</p>
            <div className="flex items-center gap-2">
              <select
                aria-label={`${title}: ${t.settings.font}`}
                className="h-9 min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
                value={font}
                onChange={(e) => change(area, { font: e.target.value as FontId })}
              >
                {FONT_IDS.map((id) => (
                  <option key={id} value={id}>
                    {t.settings.fontNames[id]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={stepButton}
                aria-label={`${title}: ${t.settings.smaller}`}
                disabled={size <= min}
                onClick={() => change(area, { size: Math.max(min, size - SIZE_STEP) })}
              >
                −
              </button>
              <output aria-label={`${title}: ${t.settings.size}`} className="w-8 text-center text-sm tabular-nums">
                {size}
              </output>
              <button
                type="button"
                className={stepButton}
                aria-label={`${title}: ${t.settings.larger}`}
                disabled={size >= max}
                onClick={() => change(area, { size: Math.min(max, size + SIZE_STEP) })}
              >
                +
              </button>
            </div>
            {area !== "interface" && (
              <p className="mt-2 break-words" style={{ fontFamily: FONTS[font], fontSize: size, lineHeight: 1.5 }}>
                {t.settings.sample}
              </p>
            )}
          </div>
        );
      })}
      <button
        type="button"
        className="text-sm text-zinc-500 underline underline-offset-4"
        onClick={() => setUiSettings({ ...ui, fonts: DEFAULT_FONTS })}
      >
        {t.settings.reset}
      </button>
    </section>
  );
}
