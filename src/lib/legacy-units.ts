/**
 * Пока в Supabase не выполнен 20261225030000_minute_billing.sql, база отдаёт остатки
 * в шагах по 2 минуты под старыми именами. Здесь они переводятся в минуты, поэтому
 * SQL и новую версию сайта можно включать в любом порядке.
 * Когда SQL выполнен, этот файл и все его вызовы можно удалить.
 */
const UNIT_MINUTES = 2;

/** Добавляет к ответу базы поля в минутах; уже имеющиеся не трогает. */
export function withMinutes<T>(row: T, names: Record<string, string>): T {
  const out = { ...row } as Record<string, unknown>;
  for (const [minutes, units] of Object.entries(names)) {
    if (out[minutes] === undefined && typeof out[units] === "number") out[minutes] = out[units] * UNIT_MINUTES;
  }
  return out as T;
}

/** Все числа объекта — из шагов в минуты. */
export const mapToMinutes = (rec: Record<string, number>) =>
  Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, v * UNIT_MINUTES]));

/** Для записи в старую базу: нечётные минуты округляются вверх. */
export const minutesToUnits = (minutes: number) => Math.ceil(minutes / UNIT_MINUTES);
