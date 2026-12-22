/** Максимальная длина одной записи, в секундах (30 минут). Меняется только здесь. */
export const MAX_RECORDING_SECONDS = 30 * 60;

/** Лимит размера аудио: запрос к функции Vercel ограничен ~4,5 МБ. */
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/** Длинная запись режется на части: в паузе после SEGMENT_MIN_SECONDS, но не позже SEGMENT_MAX_SECONDS. */
export const SEGMENT_MIN_SECONDS = 110; // 1:50
export const SEGMENT_MAX_SECONDS = 120; // 2:00

/** 1 перевод = каждые начатые 2 минуты одной записи. */
export const SECONDS_PER_TRANSLATION = 120;
