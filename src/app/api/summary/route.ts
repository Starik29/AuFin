import { createSupabaseServer } from "@/lib/supabase/server";
import { supabaseConfigured } from "@/lib/supabase/env";
import { DICTIONARIES, type ApiErrorCode } from "@/lib/i18n";
import { findLanguage } from "@/lib/languages";
import { parseEngine, translateText } from "@/lib/translate-text";
import { acquireSlot, releaseSlot } from "@/lib/translation-slot";

/**
 * Режим «Конспект»: перевод уже распознанной записи после её остановки.
 * Приложение присылает текст кусками (до SUMMARY_CHUNK_CHARS символов), чтобы
 * каждый запрос укладывался во время работы функции. Минуты за запись уже
 * списаны при распознавании; claim_summary не даёт перевести больше текста, чем
 * помещается в оплаченную длину записи.
 */
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Не больше этого числа символов за один запрос (в приложении — SUMMARY_CHUNK_CHARS). */
const MAX_CHARS = 4000;

function fail(status: number, code: ApiErrorCode) {
  return Response.json({ code, error: DICTIONARIES.ru.api[code] }, { status });
}

export async function POST(request: Request) {
  if (!supabaseConfigured) return fail(500, "supabase_missing");
  const supabase = await createSupabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return fail(401, "sign_in");

  let body: { recording_id?: unknown; text?: unknown; context?: unknown; target?: unknown; engine?: unknown };
  try {
    body = await request.json();
  } catch {
    return fail(400, "bad_request");
  }
  const recordingId = typeof body.recording_id === "string" && UUID_RE.test(body.recording_id) ? body.recording_id : "";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!recordingId || !text) return fail(400, "bad_request");
  if (text.length > MAX_CHARS) return fail(413, "summary_too_long");
  const context =
    typeof body.context === "string" && body.context.trim() ? [body.context.trim().slice(-1500)] : [];
  const language = findLanguage(String(body.target ?? ""));
  const engine = parseEngine(body.engine);
  if (engine === "claude" && !process.env.ANTHROPIC_API_KEY) return fail(500, "anthropic_key_missing");
  if (engine === "openai" && !process.env.OPENAI_API_KEY) return fail(500, "openai_key_missing");

  const slot = await acquireSlot(supabase);
  if (slot instanceof Response) return slot;
  try {
    // Перевод только в пределах оплаченной записи. Контекст тоже считается.
    const chars = text.length + (context[0]?.length ?? 0);
    const { data: claim, error } = await supabase.rpc("claim_summary", {
      p_recording_id: recordingId,
      p_chars: chars,
    });
    if (error) {
      console.error("claim_summary failed", error);
      // Функции ещё нет в базе: владелец не запустил SQL режимов.
      return fail(500, error.code === "PGRST202" ? "summary_unavailable" : "balance_failed");
    }
    if (!claim?.allowed) {
      return fail(claim?.reason === "too_long" ? 413 : 400, claim?.reason === "too_long" ? "summary_too_long" : "bad_request");
    }
    const result = await translateText({ engine, language: language.english, text, context, maxTokens: 8000 });
    if (!result.ok) return fail(502, result.code);
    return Response.json({ translation: result.translation });
  } finally {
    await releaseSlot(supabase, slot.token);
  }
}
