import Anthropic from "@anthropic-ai/sdk";
import OpenAI, { toFile } from "openai";
import { createSupabaseServer } from "@/lib/supabase/server";
import { supabaseConfigured } from "@/lib/supabase/env";
import { MAX_AUDIO_BYTES } from "@/lib/config";

export const maxDuration = 60;

const TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-transcribe";
const TRANSLATE_MODEL = "claude-opus-5-5";

const SYSTEM_PROMPT = `You are a professional Finnish-to-Russian interpreter.
You receive a transcript of spoken Finnish (it may contain colloquial speech, filler words or recognition errors).
Translate it into natural, fluent Russian that preserves the meaning, tone and register of the speaker.
If a word was clearly misrecognised, translate what the speaker most likely meant.
Earlier lines of the same conversation may be given for context: use them only to keep names, terms and references consistent, and do not translate them again.
Reply with the Russian translation only: no notes, no quotes, no transliteration.`;

type ErrorBody = { error: string };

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
  if (!process.env.ANTHROPIC_API_KEY) {
    return fail(500, "Не задан ключ ANTHROPIC_API_KEY в настройках Vercel.");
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

  const rawSeconds = Number(form.get("seconds"));
  const audioSeconds = Number.isFinite(rawSeconds) && rawSeconds > 0 ? Math.round(rawSeconds) : null;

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

  // Есть ли переводы, не идёт ли уже другой перевод и не слишком ли часто.
  // При успехе занимает "слот" пользователя до конца запроса.
  const { data: status, error: statusError } = await supabase.rpc("begin_translation");
  if (statusError) {
    console.error("begin_translation failed", statusError);
    return fail(500, "Не удалось проверить баланс переводов.");
  }
  if (!status?.allowed) {
    const reason: string = status?.reason ?? "no_credits";
    if (reason === "busy") {
      return fail(429, "Предыдущий перевод ещё не закончен. Подождите немного.");
    }
    if (reason === "rate_limited") {
      const seconds: number = status?.retry_after ?? 60;
      const wait = seconds < 3600 ? `${Math.ceil(seconds / 60)} мин.` : `${Math.ceil(seconds / 3600)} ч.`;
      const response = fail(429, `Слишком много запросов. Попробуйте через ${wait}`);
      response.headers.set("Retry-After", String(status?.retry_after ?? 60));
      return response;
    }
    return Response.json({ error: "no_credits", reason, status }, { status: 402 });
  }

  try {
    return await translate(supabase, audio, audioSeconds, context);
  } finally {
    const { error } = await supabase.rpc("end_translation");
    if (error) console.error("end_translation failed", error);
  }
}

async function translate(
  supabase: Awaited<ReturnType<typeof createSupabaseServer>>,
  audio: Blob,
  audioSeconds: number | null,
  context: string[],
): Promise<Response> {
  // 1. Распознавание финской речи
  let finnish: string;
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

  if (!finnish) {
    return Response.json({ finnish: "", russian: "" });
  }

  // 2. Перевод на русский
  let russian: string;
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
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `${contextBlock}Translate this Finnish transcript into Russian:\n<transcript>\n${finnish}\n</transcript>`,
        },
      ],
    });
    if (response.stop_reason === "refusal") {
      return Response.json({ finnish, russian: "", error: "Модель отказалась переводить этот текст." });
    }
    russian = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
  } catch (error) {
    console.error("Translation failed", error);
    if (error instanceof Anthropic.AuthenticationError) {
      return Response.json({ finnish, russian: "", error: "Anthropic не принял ключ. Проверьте ANTHROPIC_API_KEY." });
    }
    return Response.json({ finnish, russian: "", error: "Не удалось перевести текст." });
  }

  // Перевод получен: списываем его и возвращаем новый баланс.
  if (russian) {
    const { error: consumeError } = await supabase.rpc("consume_translation", { p_audio_seconds: audioSeconds });
    if (consumeError) console.error("consume_translation failed", consumeError);
  }
  const { data: newStatus } = await supabase.rpc("translation_status");

  return Response.json({ finnish, russian, status: newStatus });
}
