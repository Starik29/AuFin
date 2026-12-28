/** Максимальная длина одной записи, в секундах (30 минут). Меняется только здесь. */
export const MAX_RECORDING_SECONDS = 30 * 60;

/** Лимит размера аудио: запрос к функции Vercel ограничен ~4,5 МБ. */
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/**
 * Запись режется на части, чтобы перевод появлялся по ходу речи. Для каждого режима:
 * min — раньше не режем; в паузе после min; после shortPause годится и короткая пауза;
 * max — режем в любом случае. Сервер принимает не больше 30 частей в минуту и по
 * одной за раз (begin_translation), поэтому min не делать меньше ~2 секунд.
 * На списание минут длина части не влияет.
 */
export const MODE_SEGMENTS = {
  subtitles: { min: 3, shortPause: 5, max: 8 },
  phrases: { min: 2, shortPause: 8, max: 15 },
  sentences: { min: 15, shortPause: 20, max: 25 },
  summary: { min: 15, shortPause: 20, max: 25 },
} as const;

/** «Конспект»: после остановки текст переводится кусками не длиннее этого (сервер принимает до 4000). */
export const SUMMARY_CHUNK_CHARS = 2500;

/**
 * Пользователю и управляющему всё показываем в минутах. Раньше в базе остатки и списания
 * хранились в шагах (поля *_units, pack_balance, pass_daily_cap):
 * 1 шаг = 2 минуты. Нужно только для legacy-units.ts.
 */
export const UNIT_MINUTES = 2;
export const unitsToMinutes = (units: number) => units * UNIT_MINUTES;
/** Нечётные минуты округляются вверх, как и в функциях базы. */
export const minutesToUnits = (minutes: number) => Math.ceil(minutes / UNIT_MINUTES);
