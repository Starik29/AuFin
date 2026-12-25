/** Максимальная длина одной записи, в секундах (30 минут). Меняется только здесь. */
export const MAX_RECORDING_SECONDS = 30 * 60;

/** Лимит размера аудио: запрос к функции Vercel ограничен ~4,5 МБ. */
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/**
 * Запись режется на части, чтобы перевод появлялся по ходу речи: в паузе после
 * SEGMENT_MIN_SECONDS; после SEGMENT_SHORT_PAUSE_SECONDS годится и короткая пауза;
 * не позже SEGMENT_MAX_SECONDS. Не делать короче ~5 секунд: сервер принимает не больше
 * 12 частей в минуту (begin_translation). На списание минут длина части не влияет.
 */
export const SEGMENT_MIN_SECONDS = 15;
export const SEGMENT_SHORT_PAUSE_SECONDS = 20;
export const SEGMENT_MAX_SECONDS = 25;

/**
 * Пользователю и управляющему всё показываем в минутах. Раньше в базе остатки и списания
 * хранились в шагах (поля *_units, pack_balance, pass_daily_cap):
 * 1 шаг = 2 минуты. Нужно только для legacy-units.ts.
 */
export const UNIT_MINUTES = 2;
export const unitsToMinutes = (units: number) => units * UNIT_MINUTES;
/** Нечётные минуты округляются вверх, как и в функциях базы. */
export const minutesToUnits = (minutes: number) => Math.ceil(minutes / UNIT_MINUTES);
