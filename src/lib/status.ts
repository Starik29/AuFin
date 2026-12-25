import type { Dictionary } from "./i18n";

/** Ответ функции translation_status из базы. */
export type TranslationStatus = {
  allowed: boolean;
  reason: "trial_used_up" | "paid_used_up" | "pass_daily_limit" | "daily_free_limit" | "blocked" | "no_profile" | null;
  is_admin?: boolean;
  is_manager?: boolean;
  next_reset?: string;
  trial_remaining?: number;
  pack_balance?: number;
  pass_until?: string | null;
  pass_used_today?: number;
  pass_daily_cap?: number;
  daily_free_units?: number;
  daily_used_today?: number;
};

export function blockedMessage(reason: TranslationStatus["reason"], t: Dictionary): string {
  switch (reason) {
    case "trial_used_up":
      return t.status.trialUsedUp;
    case "paid_used_up":
      return t.status.paidUsedUp;
    case "blocked":
      return t.status.blocked;
    case "daily_free_limit":
      return t.status.dailyFreeLimit;
    case "pass_daily_limit":
      return t.status.passDailyLimit;
    default:
      return t.status.unavailable;
  }
}

/** Сколько переводов уже потрачено за всё время, по источникам. */
export type UsedUnits = { trial: number; pack: number };

/** Остаток одного вида, в минутах записи. total = null, пока неизвестно, из скольки. */
export type MinuteRow = { left: number; total: number | null } & (
  | { kind: "daily" | "trial" | "pack" }
  | { kind: "pass"; until: string }
);

/** 1 перевод = 2 минуты записи. */
const UNIT_MINUTES = 2;

/** Остатки для меню аккаунта, в порядке списания. Пусто, если минут нет и не было. */
export function minuteRows(s: TranslationStatus | null, used: UsedUnits | null): MinuteRow[] {
  if (!s) return [];
  const rows: MinuteRow[] = [];
  const dailyTotal = s.daily_free_units ?? 0;
  if (dailyTotal > 0) {
    const left = Math.max(0, dailyTotal - (s.daily_used_today ?? 0));
    rows.push({ kind: "daily", left: left * UNIT_MINUTES, total: dailyTotal * UNIT_MINUTES });
  }
  // Бесплатные и пакет: в базе хранится только остаток, поэтому всего = остаток + потрачено.
  const balance = (kind: "trial" | "pack", left: number): MinuteRow => ({
    kind,
    left: left * UNIT_MINUTES,
    total: used ? (left + used[kind]) * UNIT_MINUTES : null,
  });
  const trial = balance("trial", s.trial_remaining ?? 0);
  const pack = balance("pack", s.pack_balance ?? 0);
  if (trial.left) rows.push(trial);
  if (s.pass_until && new Date(s.pass_until) > new Date()) {
    const cap = s.pass_daily_cap ?? 100;
    const left = Math.max(0, cap - (s.pass_used_today ?? 0));
    rows.push({ kind: "pass", until: s.pass_until, left: left * UNIT_MINUTES, total: cap * UNIT_MINUTES });
  }
  if (pack.left) rows.push(pack);
  // Всё израсходовано: показываем «0 из N», а не пустое место.
  if (rows.length === 0) rows.push(...[trial, pack].filter((row) => row.total));
  return rows;
}
