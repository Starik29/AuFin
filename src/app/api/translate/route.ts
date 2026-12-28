import Anthropic from "@anthropic-ai/sdk";
import OpenAI, { toFile } from "openai";
import { createSupabaseServer } from "@/lib/supabase/server";
import { supabaseConfigured } from "@/lib/supabase/env";
import { MAX_AUDIO_BYTES } from "@/lib/config";
import { DICTIONARIES, type ApiErrorCode } from "@/lib/i18n";
import { findLanguage } from "@/lib/languages";

export const maxDuration = 60;

const TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-transcribe";
const TRANSLATE_MODEL = "claude-opus-5-5";
/** Модель OpenAI для перевода; можно заменить переменной OPENAI_TRANSLATE_MODEL в Vercel. */
const OPENAI_TRANSLATE_MODEL = process.env.OPENAI_TRANSLATE_MODEL || "gpt-5.5";

/** Переводчик, выбранный в настройках: Claude (Anthropic) или OpenAI. */
type Engine = "claude" | "openai";

function systemPrompt(language: string): string {
  return `You are a professional Finnish-to-${language} interpreter.
You receive a transcript of spoken Finnish (it may contain colloquial speech, filler words or recognition errors).
Translate it into natural, fluent ${language} that preserves the meaning, tone and register of the speaker.
If a word was clearly misrecognised, translate what the speaker most likely meant.
The transcript is one part of a longer recording and may start or end mid-sentence: translate exactly what is there, without completing or commenting on it.
Earlier lines of the same conversation may be given for context: use them only to keep names, terms and references consistent, and do not translate them again.
Reply with the ${language} translation only: no notes, no quotes, no transliteration.`;
}

/** code — для приложения (текст на языке интерфейса), error — запасной текст. */
function apiError(code: ApiErrorCode) {
  return { code, error: DICTIONARIES.ru.api[code] };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Для оценки длительности по размеру: запись идёт с битрейтом ~32 кбит/с. */
const BYTES_PER_SECOND_ESTIMATE = 6000;

function fail(status: number, code: ApiErrorCode) {
  return Response.json(apiError(code), { status });
}

function extensionFor(mime: string): string {
  const type = mime.split(";")[0].trim();
  if (type.includes("webm")) return "webm";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  if (type.includes("m4a")) return "m4a";
  return "mp4";
}

export async function POST(request: Request) {
  if (!supabaseConfigured) {
    return fail(500, "supabase_missing");
  }
  const supabase = await createSupabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) {
    return fail(401, "sign_in");
  }

  if (!process.env.OPENAI_API_KEY) {
    return fail(500, "openai_key_missing");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "bad_request");
  }

  const audio = form.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return fail(400, "no_audio");
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return fail(413, "audio_too_big");
  }

  // Часть какой записи это: длинная запись приходит несколькими частями с одним id.
  const rawRecordingId = form.get("recording_id");
  const recordingId =
    typeof rawRecordingId === "string" && UUID_RE.test(rawRecordingId) ? rawRecordingId : crypto.randomUUID();
  const rawSeconds = Number(form.get("seconds"));
  const clientSeconds = Number.isFinite(rawSeconds) && rawSeconds > 0 ? rawSeconds : 0;

  // Один запрос за раз на пользователя и не больше 12 в минуту. Без этого
  // параллельные запросы проходили проверку баланса до того, как первый из них
  // списал перевод, и один оставшийся перевод можно было потратить много раз.
  const slot = await acquireSlot(supabase);
  if (slot instanceof Response) return slot;
  try {
    return await processPart(supabase, form, audio, recordingId, clientSeconds);
  } finally {
    // У администратора слота нет (token = null).
    if (slot.token) {
      const { error } = await supabase.rpc("end_translation", { p_token: slot.token });
      if (error) console.error("end_translation failed", error);
    }
  }
}

type Supabase = Awaited<ReturnType<typeof createSupabaseServer>>;

/** Сколько ждать, пока закончится предыдущая часть того же пользователя. */
const SLOT_WAIT_MS = 25_000;
const SLOT_POLL_MS = 1_000;

/**
 * Занимает слот пользователя. Возвращает ответ с ошибкой или токен слота.
 * Токен знает только сервер: освободить слот можно только с ним.
 */
async function acquireSlot(supabase: Supabase): Promise<Response | { token: string | null }> {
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

async function processPart(
  supabase: Supabase,
  form: FormData,
  audio: Blob,
  recordingId: string,
  clientSeconds: number,
): Promise<Response> {
  // Хватает ли минут на эту часть и не превышены ли 30 минут.
  const { data: precheck, error: precheckError } = await supabase.rpc("recording_precheck", {
    p_recording_id: recordingId,
    p_seconds: clientSeconds,
  });
  if (precheckError) {
    console.error("recording_precheck failed", precheckError);
    return fail(500, "balance_failed");
  }
  if (!precheck?.allowed) {
    const { data: status } = await supabase.rpc("translation_status");
    if (precheck?.reason === "too_long") {
      return Response.json({ error: "too_long", status }, { status: 413 });
    }
    return Response.json({ error: "no_credits", reason: status?.reason ?? precheck?.reason, status }, { status: 402 });
  }

  // Настройки пользователя: нужен ли перевод и на какой язык.
  const wantTranslation = form.get("translate") !== "0";
  const language = findLanguage(String(form.get("target") ?? ""));
  const engine: Engine = form.get("engine") === "openai" ? "openai" : "claude";
  if (wantTranslation && engine === "claude" && !process.env.ANTHROPIC_API_KEY) {
    return fail(500, "anthropic_key_missing");
  }

  let context: string[] = [];
  const rawContext = form.get("context");
  if (typeof rawContext === "string") {
    try {
      const parsed: unknown = JSON.parse(rawContext);
      if (Array.isArray(parsed)) {
        context = parsed.filter((x): x is string => typeof x === "string").slice(-5);
      }
    } catch {
      // контекст необязателен
    }
  }

  // 1. Распознавание финской речи
  let finnish: string;
  let audioSeconds: number;
  try {
    const openai = new OpenAI();
    const file = await toFile(audio, `audio.${extensionFor(audio.type)}`, {
      type: audio.type || "audio/mp4",
    });
    const transcription = await openai.audio.transcriptions.create({
      file,
      model: TRANSCRIBE_MODEL,
      ...(TRANSCRIBE_MODEL === "gpt-transcribe" ? { languages: ["fi"] } : { language: "fi" }),
    });
    finnish = transcription.text.trim();
    // Длительность берём у OpenAI; если её нет, оцениваем по размеру файла
    // (не меньше, чем сообщил телефон).
    // OpenAI может округлить длительность вверх до целой секунды. На коротких частях это
    // накапливалось бы в лишнюю минуту, поэтому в пределах 1 секунды верим телефону.
    const measured = transcription.usage?.type === "duration" ? transcription.usage.seconds : undefined;
    audioSeconds =
      measured !== undefined
        ? Math.min(measured, Math.max(clientSeconds, measured - 1))
        : Math.max(clientSeconds, audio.size / BYTES_PER_SECOND_ESTIMATE);
  } catch (error) {
    console.error("Transcription failed", error);
    if (error instanceof OpenAI.AuthenticationError) {
      return fail(502, "openai_key_rejected");
    }
    if (error instanceof OpenAI.RateLimitError) {
      return fail(502, "openai_limit");
    }
    return fail(502, "transcribe_failed");
  }

  // Время записи учитывается, даже если в этой части была тишина.
  async function charge() {
    const { error } = await supabase.rpc("consume_recording_chunk", {
      p_recording_id: recordingId,
      p_seconds: audioSeconds,
    });
    if (error) console.error("consume_recording_chunk failed", error);
    const { data } = await supabase.rpc("translation_status");
    return data;
  }

  if (!finnish || !wantTranslation) {
    return Response.json({ finnish, translation: "", status: await charge() });
  }

  // 2. Перевод на выбранный язык выбранным переводчиком
  const contextBlock = context.length
    ? `Earlier in this conversation (context only):\n<context>\n${context.join("\n")}\n</context>\n\n`
    : "";
  const prompt = `${contextBlock}Translate this Finnish transcript into ${language.english}:\n<transcript>\n${finnish}\n</transcript>`;

  let translation: string;
  if (engine === "openai") {
    try {
      const openai = new OpenAI();
      const response = await openai.responses.create({
        model: OPENAI_TRANSLATE_MODEL,
        instructions: systemPrompt(language.english),
        input: prompt,
        max_output_tokens: 4000,
      });
      translation = response.output_text.trim();
    } catch (error) {
      console.error("OpenAI translation failed", error);
      if (error instanceof OpenAI.AuthenticationError) {
        return Response.json({ finnish, translation: "", ...apiError("openai_key_rejected") });
      }
      if (error instanceof OpenAI.RateLimitError) {
        return Response.json({ finnish, translation: "", ...apiError("openai_limit") });
      }
      if (error instanceof OpenAI.NotFoundError) {
        return Response.json({ finnish, translation: "", ...apiError("openai_model_missing") });
      }
      return Response.json({ finnish, translation: "", ...apiError("translate_failed") });
    }
  } else {
    try {
      const anthropic = new Anthropic();
      const response = await anthropic.beta.messages.create({
        model: TRANSLATE_MODEL,
        max_tokens: 4000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system: systemPrompt(language.english),
        messages: [{ role: "user", content: prompt }],
      });
      if (response.stop_reason === "refusal") {
        return Response.json({ finnish, translation: "", ...apiError("translate_refused") });
      }
      translation = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
    } catch (error) {
      console.error("Translation failed", error);
      if (error instanceof Anthropic.AuthenticationError) {
        return Response.json({ finnish, translation: "", ...apiError("anthropic_key_rejected") });
      }
      return Response.json({ finnish, translation: "", ...apiError("translate_failed") });
    }
  }

  // Перевод получен: учитываем время этой части и возвращаем новый баланс.
  const newStatus = translation ? await charge() : (await supabase.rpc("translation_status")).data;
  return Response.json({ finnish, translation, status: newStatus });
}
