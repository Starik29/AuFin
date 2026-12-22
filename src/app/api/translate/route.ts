import Anthropic from "@anthropic-ai/sdk";
import OpenAI, { toFile } from "openai";
import { createSupabaseServer } from "@/lib/supabase/server";
import { supabaseConfigured } from "@/lib/supabase/env";
import { MAX_AUDIO_BYTES } from "@/lib/config";
import { findLanguage } from "@/lib/languages";

export const maxDuration = 60;

const TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-transcribe";
const TRANSLATE_MODEL = "claude-opus-5-5";

function systemPrompt(language: string): string {
  return `You are a professional Finnish-to-${language} interpreter.
You receive a transcript of spoken Finnish (it may contain colloquial speech, filler words or recognition errors).
Translate it into natural, fluent ${language} that preserves the meaning, tone and register of the speaker.
If a word was clearly misrecognised, translate what the speaker most likely meant.
Earlier lines of the same conversation may be given for context: use them only to keep names, terms and references consistent, and do not translate them again.
Reply with the ${language} translation only: no notes, no quotes, no transliteration.`;
}

type ErrorBody = { error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Для оценки длительности по размеру: запись идёт с битрейтом ~32 кбит/с. */
const BYTES_PER_SECOND_ESTIMATE = 6000;

function fail(status: number, error: string) {
  return Response.json({ error } satisfies ErrorBody, { status });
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
    return fail(500, "Не настроено подключение к Supabase.");
  }
  const supabase = await createSupabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) {
    return fail(401, "Войдите в аккаунт.");
  }

  if (!process.env.OPENAI_API_KEY) {
    return fail(500, "Не задан ключ OPENAI_API_KEY в настройках Vercel.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "Не удалось прочитать запрос.");
  }

  const audio = form.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return fail(400, "Аудио не получено.");
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return fail(413, "Запись слишком большая.");
  }

  // Часть какой записи это: длинная запись приходит несколькими частями с одним id.
  const rawRecordingId = form.get("recording_id");
  const recordingId =
    typeof rawRecordingId === "string" && UUID_RE.test(rawRecordingId) ? rawRecordingId : crypto.randomUUID();
  const rawSeconds = Number(form.get("seconds"));
  const clientSeconds = Number.isFinite(rawSeconds) && rawSeconds > 0 ? rawSeconds : 0;

  // Хватает ли переводов на эту часть и не превышены ли 30 минут.
  const { data: precheck, error: precheckError } = await supabase.rpc("recording_precheck", {
    p_recording_id: recordingId,
    p_seconds: clientSeconds,
  });
  if (precheckError) {
    console.error("recording_precheck failed", precheckError);
    return fail(500, "Не удалось проверить баланс переводов.");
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
  if (wantTranslation && !process.env.ANTHROPIC_API_KEY) {
    return fail(500, "Не задан ключ ANTHROPIC_API_KEY в настройках Vercel.");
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
    audioSeconds =
      transcription.usage?.type === "duration"
        ? transcription.usage.seconds
        : Math.max(clientSeconds, audio.size / BYTES_PER_SECOND_ESTIMATE);
  } catch (error) {
    console.error("Transcription failed", error);
    if (error instanceof OpenAI.AuthenticationError) {
      return fail(502, "OpenAI не принял ключ. Проверьте OPENAI_API_KEY.");
    }
    if (error instanceof OpenAI.RateLimitError) {
      return fail(502, "OpenAI: превышен лимит или закончился баланс.");
    }
    return fail(502, "Не удалось распознать речь.");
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

  // 2. Перевод на выбранный язык
  let translation: string;
  try {
    const anthropic = new Anthropic();
    const contextBlock = context.length
      ? `Earlier in this conversation (context only):\n<context>\n${context.join("\n")}\n</context>\n\n`
      : "";
    const response = await anthropic.beta.messages.create({
      model: TRANSLATE_MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: systemPrompt(language.english),
      messages: [
        {
          role: "user",
          content: `${contextBlock}Translate this Finnish transcript into ${language.english}:\n<transcript>\n${finnish}\n</transcript>`,
        },
      ],
    });
    if (response.stop_reason === "refusal") {
      return Response.json({ finnish, translation: "", error: "Модель отказалась переводить этот текст." });
    }
    translation = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
  } catch (error) {
    console.error("Translation failed", error);
    if (error instanceof Anthropic.AuthenticationError) {
      return Response.json({ finnish, translation: "", error: "Anthropic не принял ключ. Проверьте ANTHROPIC_API_KEY." });
    }
    return Response.json({ finnish, translation: "", error: "Не удалось перевести текст." });
  }

  // Перевод получен: учитываем время этой части и возвращаем новый баланс.
  const newStatus = translation ? await charge() : (await supabase.rpc("translation_status")).data;
  return Response.json({ finnish, translation, status: newStatus });
}
