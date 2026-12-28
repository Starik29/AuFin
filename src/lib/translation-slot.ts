import type { ApiErrorCode } from "@/lib/i18n";
import { DICTIONARIES } from "@/lib/i18n";
import type { createSupabaseServer } from "@/lib/supabase/server";

/** Слот пользователя: один запрос перевода за раз и ограничение частоты (begin_translation). */

function fail(status: number, code: ApiErrorCode) {
  return Response.json({ code, error: DICTIONARIES.ru.api[code] }, { status });
}

export type Supabase = Awaited<ReturnType<typeof createSupabaseServer>>;

/** Сколько ждать, пока закончится предыдущая часть того же пользователя. */
const SLOT_WAIT_MS = 25_000;
const SLOT_POLL_MS = 1_000;

/**
 * Занимает слот пользователя. Возвращает ответ с ошибкой или токен слота.
 * Токен знает только сервер: освободить слот можно только с ним.
 */
export async function acquireSlot(supabase: Supabase): Promise<Response | { token: string | null }> {
  const deadline = Date.now() + SLOT_WAIT_MS;
  for (;;) {
    const { data, error } = await supabase.rpc("begin_translation");
    if (error) {
      console.error("begin_translation failed", error);
      return fail(500, "balance_failed");
    }
    if (data?.allowed) return { token: typeof data.token === "string" ? data.token : null };
    if (data?.reason === "rate_limited") {
      const response = fail(429, "rate_limited");
      response.headers.set("Retry-After", String(data.retry_after ?? 60));
      return response;
    }
    if (data?.reason !== "busy" || Date.now() + SLOT_POLL_MS > deadline) {
      return fail(429, "busy");
    }
    await new Promise((resolve) => setTimeout(resolve, SLOT_POLL_MS));
  }
}


/** Освобождает слот, занятый acquireSlot. У администратора слота нет (token = null). */
export async function releaseSlot(supabase: Supabase, token: string | null) {
  if (!token) return;
  const { error } = await supabase.rpc("end_translation", { p_token: token });
  if (error) console.error("end_translation failed", error);
}
