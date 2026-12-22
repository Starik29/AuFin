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

export function blockedMessage(reason: TranslationStatus["reason"]): string {
  switch (reason) {
    case "trial_used_up":
      return "Закончились бесплатные переводы";
    case "paid_used_up":
      return "Закончились купленные переводы";
    case "blocked":
      return "Аккаунт заблокирован. Обратитесь к администратору.";
    case "daily_free_limit":
      return "Исчерпан суточный лимит бесплатных минут. Новые появятся после обнуления.";
    case "pass_daily_limit":
      return "Исчерпан дневной лимит пропуска. Новые переводы появятся после обнуления.";
    default:
      return "Переводы недоступны";
  }
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Короткая строка с остатком для шапки. */
export function balanceLabel(s: TranslationStatus | null): string {
  if (!s) return "";
  if (s.is_admin) return "Без лимита";
  const parts: string[] = [];
  if ((s.daily_free_units ?? 0) > 0) {
    const left = Math.max(0, (s.daily_free_units ?? 0) - (s.daily_used_today ?? 0)) * 2;
    parts.push(`Осталось на сегодня: ${left} из ${(s.daily_free_units ?? 0) * 2} мин`);
  }
  if ((s.trial_remaining ?? 0) > 0) parts.push(`Бесплатных: ${s.trial_remaining}`);
  if (s.pass_until && new Date(s.pass_until) > new Date()) {
    parts.push(`Пропуск до ${formatDate(s.pass_until)}, сегодня ${s.pass_used_today ?? 0}/${s.pass_daily_cap ?? 100}`);
  }
  if ((s.pack_balance ?? 0) > 0) parts.push(`В пакете: ${s.pack_balance}`);
  return parts.join(" · ") || "Переводов нет";
}

/** Примерно сколько минут записи осталось (1 перевод = 2 минуты). null — без лимита. */
export function minutesLeft(s: TranslationStatus | null): number | null {
  if (!s) return 0;
  if (s.is_admin) return null;
  let units = (s.trial_remaining ?? 0) + (s.pack_balance ?? 0);
  units += Math.max(0, (s.daily_free_units ?? 0) - (s.daily_used_today ?? 0));
  if (s.pass_until && new Date(s.pass_until) > new Date()) {
    units += Math.max(0, (s.pass_daily_cap ?? 100) - (s.pass_used_today ?? 0));
  }
  return units * 2;
}
