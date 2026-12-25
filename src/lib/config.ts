/** Максимальная длина одной записи, в секундах (30 минут). Меняется только здесь. */
export const MAX_RECORDING_SECONDS = 30 * 60;

/** Лимит размера аудио: запрос к функции Vercel ограничен ~4,5 МБ. */
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/** Длинная запись режется на части: в паузе после SEGMENT_MIN_SECONDS, но не позже SEGMENT_MAX_SECONDS. */
export const SEGMENT_MIN_SECONDS = 110; // 1:50
export const SEGMENT_MAX_SECONDS = 120; // 2:00

/**
 * Пользователю и управляющему всё показываем в минутах. В базе остатки и списания
 * хранятся в шагах (поля *_units, pack_balance, pass_daily_cap):
 * 1 шаг = каждые начатые 2 минуты одной записи.
 */
export const UNIT_MINUTES = 2;
export const unitsToMinutes = (units: number) => units * UNIT_MINUTES;
/** Нечётные минуты округляются вверх, как и в функциях базы. */
export const minutesToUnits = (minutes: number) => Math.ceil(minutes / UNIT_MINUTES);
