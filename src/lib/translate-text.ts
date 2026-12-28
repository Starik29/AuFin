import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { ApiErrorCode } from "@/lib/i18n";

/** Перевод текста выбранным переводчиком. Используют /api/translate и /api/summary. */

const CLAUDE_MODEL = "claude-opus-5-5";
/** Модель OpenAI для перевода; можно заменить переменной OPENAI_TRANSLATE_MODEL в Vercel. */
const OPENAI_MODEL = process.env.OPENAI_TRANSLATE_MODEL || "gpt-5.5";

/** Переводчик, выбранный в настройках: Claude (Anthropic) или OpenAI. */
export type Engine = "claude" | "openai";
export const parseEngine = (value: unknown): Engine => (value === "openai" ? "openai" : "claude");

function systemPrompt(language: string): string {
  return `You are a professional Finnish-to-${language} interpreter.
You receive a transcript of spoken Finnish (it may contain colloquial speech, filler words or recognition errors).
Translate it into natural, fluent ${language} that preserves the meaning, tone and register of the speaker.
If a word was clearly misrecognised, translate what the speaker most likely meant.
The transcript is one part of a longer recording and may start or end mid-sentence: translate exactly what is there, without completing or commenting on it.
Earlier lines of the same conversation may be given for context: use them only to keep names, terms and references consistent, and do not translate them again.
Reply with the ${language} translation only: no notes, no quotes, no transliteration.`;
}

/** Делит распознанный текст на предложения по знакам конца предложения. */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+(?=\S)/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

export type TranslateResult =
  | { ok: true; translation: string; pairs?: { original: string; translation: string }[] }
  | { ok: false; code: ApiErrorCode };

/**
 * Переводит text. Если bySentence и в тексте несколько предложений, переводит их
 * по отдельности и возвращает пары «оригинал — перевод» (pairs). Если ответ не
 * удалось разобрать по строкам, возвращает перевод целиком без pairs.
 */
export async function translateText(options: {
  engine: Engine;
  language: string;
  text: string;
  context?: string[];
  bySentence?: boolean;
  maxTokens?: number;
}): Promise<TranslateResult> {
  const { engine, language, text, context = [] } = options;
  const sentences = options.bySentence ? splitSentences(text) : [];
  const numbered = sentences.length > 1;

  const contextBlock = context.length
    ? `Earlier in this conversation (context only):\n<context>\n${context.join("\n")}\n</context>\n\n`
    : "";
  const prompt = numbered
    ? `${contextBlock}Translate each numbered Finnish sentence into ${language}. Reply with exactly ${sentences.length} lines, one per sentence, in the same order, each starting with its number and a period (for example "1. ...").\n<transcript>\n${sentences.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n</transcript>`
    : `${contextBlock}Translate this Finnish transcript into ${language}:\n<transcript>\n${text}\n</transcript>`;
  const maxTokens = options.maxTokens ?? 4000;

  let output: string;
  if (engine === "openai") {
    try {
      const response = await new OpenAI().responses.create({
        model: OPENAI_MODEL,
        instructions: systemPrompt(language),
        input: prompt,
        max_output_tokens: maxTokens,
      });
      output = response.output_text.trim();
    } catch (error) {
      console.error("OpenAI translation failed", error);
      if (error instanceof OpenAI.AuthenticationError) return { ok: false, code: "openai_key_rejected" };
      if (error instanceof OpenAI.RateLimitError) return { ok: false, code: "openai_limit" };
      if (error instanceof OpenAI.NotFoundError) return { ok: false, code: "openai_model_missing" };
      return { ok: false, code: "translate_failed" };
    }
  } else {
    try {
      const response = await new Anthropic().beta.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: maxTokens,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system: systemPrompt(language),
        messages: [{ role: "user", content: prompt }],
      });
      if (response.stop_reason === "refusal") return { ok: false, code: "translate_refused" };
      output = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
    } catch (error) {
      console.error("Translation failed", error);
      if (error instanceof Anthropic.AuthenticationError) return { ok: false, code: "anthropic_key_rejected" };
      return { ok: false, code: "translate_failed" };
    }
  }

  if (!numbered) return { ok: true, translation: output };

  // Разбираем строки "N. перевод"; если не сходится — отдаём перевод целиком.
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const byNumber = new Map<number, string>();
  for (const line of lines) {
    const m = /^(\d+)[.)]\s*(.*)$/.exec(line);
    if (m) byNumber.set(Number(m[1]), m[2].trim());
  }
  const translations = sentences.map((_, i) => byNumber.get(i + 1) ?? "");
  if (byNumber.size !== sentences.length || translations.some((t) => !t)) {
    return { ok: true, translation: lines.map((l) => l.replace(/^\d+[.)]\s*/, "")).join(" ") };
  }
  return {
    ok: true,
    translation: translations.join(" "),
    pairs: sentences.map((original, i) => ({ original, translation: translations[i] })),
  };
}
