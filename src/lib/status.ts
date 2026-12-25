import type { Dictionary } from "./i18n";
import { withMinutes } from "./legacy-units";

/** Ответ функции translation_status из базы. */
export type TranslationStatus = {
  allowed: boolean;
  reason: "trial_used_up" | "paid_used_up" | "pass_daily_limit" | "daily_free_limit" | "blocked" | "no_profile" | null;
  is_admin?: boolean;
  is_manager?: boolean;
  next_reset?: string;
  trial_minutes?: number;
  trial_used_minutes?: number;
  pack_minutes?: number;
  pack_used_minutes?: number;
  pass_until?: string | null;
  pass_used_minutes?: number;
  pass_daily_minutes?: number;
  daily_free_minutes?: number;
  daily_used_minutes?: number;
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

/** Остаток одного вида, в минутах записи. total = null, пока неизвестно, из скольки. */
export type MinuteRow = { left: number; total: number | null } & (
  | { kind: "daily" | "trial" | "pack" }
  | { kind: "pass"; until: string }
);

/** Остатки для меню аккаунта, в порядке списания. Пусто, если минут нет и не было. */
export function minuteRows(status: TranslationStatus | null): MinuteRow[] {
  if (!status) return [];
  const s = withMinutes(status, {
    trial_minutes: "trial_remaining",
    pack_minutes: "pack_balance",
    pass_used_minutes: "pass_used_today",
    pass_daily_minutes: "pass_daily_cap",
    daily_free_minutes: "daily_free_units",
    daily_used_minutes: "daily_used_today",
  });
  const rows: MinuteRow[] = [];
  const dailyTotal = s.daily_free_minutes ?? 0;
  if (dailyTotal > 0) {
    rows.push({ kind: "daily", left: Math.max(0, dailyTotal - (s.daily_used_minutes ?? 0)), total: dailyTotal });
  }
  // Бесплатные и пакет: в базе хранится только остаток, поэтому всего = остаток + потрачено.
  const balance = (kind: "trial" | "pack", left = 0, used?: number): MinuteRow => ({
    kind,
    left,
    total: used === undefined ? null : left + used,
  });
  const trial = balance("trial", s.trial_minutes, s.trial_used_minutes);
  const pack = balance("pack", s.pack_minutes, s.pack_used_minutes);
  if (trial.left) rows.push(trial);
  if (s.pass_until && new Date(s.pass_until) > new Date()) {
    const total = s.pass_daily_minutes ?? 200;
    rows.push({ kind: "pass", until: s.pass_until, left: Math.max(0, total - (s.pass_used_minutes ?? 0)), total });
  }
  if (pack.left) rows.push(pack);
  // Всё израсходовано: показываем «0 из N», а не пустое место.
  if (rows.length === 0) rows.push(...[trial, pack].filter((row) => row.total));
  return rows;
}

/** Короткий остаток для шапки: сумма всего, что можно потратить сейчас. Пусто, пока остаток не загружен. */
export function headerBalance(s: TranslationStatus | null, t: Dictionary): string {
  if (!s) return "";
  if (s.is_admin) return t.status.unlimited;
  return t.account.headerLeft(minuteRows(s).reduce((sum, row) => sum + row.left, 0));
}
