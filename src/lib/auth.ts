import { createHash, timingSafeEqual } from "node:crypto";

/** Сравнивает код из запроса с ACCESS_CODE за постоянное время. */
export function isAccessCodeValid(code: string | null): boolean {
  const expected = process.env.ACCESS_CODE;
  if (!expected || !code) return false;
  const a = createHash("sha256").update(code).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export const ACCESS_CODE_HEADER = "x-access-code";
