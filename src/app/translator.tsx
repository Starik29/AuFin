"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

/** true, пока у браузера есть сеть. */
function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}
import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import {
  MAX_AUDIO_BYTES,
  MAX_RECORDING_SECONDS,
  MODE_SEGMENTS,
  SUMMARY_CHUNK_CHARS,
} from "@/lib/config";
import { blockedMessage, headerBalance, type TranslationStatus } from "@/lib/status";
import { getSupabase } from "@/lib/supabase/client";
import { supabaseConfigured } from "@/lib/supabase/env";
import type { ApiErrorCode } from "@/lib/i18n";
import { currentT, FONTS, useT, useUiSettings, type FontChoice } from "@/lib/ui-settings";
import { FontSettings } from "./font-settings";
import { LanguageSwitcher } from "./language-switcher";
import AccountMenu from "./account-menu";
import Feedback from "./feedback";
import { useFollowScroll } from "./use-follow-scroll";
import { DEFAULT_TARGET, findLanguage, TARGET_LANGUAGES, type TargetCode } from "@/lib/languages";

type Message = {
  id: string;
  time: string;
  finnish: string;
  /** Перевод (раньше поле называлось russian). */
  translation: string;
  /** Короткое имя языка перевода, например RU. */
  lang?: string;
  error?: string;
  /** Части записи ещё обрабатываются. */
  pending?: boolean;
  /** В каком режиме сделана запись (у старых сообщений нет). */
  mode?: Mode;
  /** «Конспект»: запись закончена, идёт перевод всего текста. */
  summarizing?: boolean;
};

type Phase = "idle" | "recording" | "processing";

const CHAT_KEY = "aufin.chat";
/** Настройки отображения и перевода (localStorage, на этом устройстве). */
const SETTINGS_KEY = "aufin.settings";

/** Кто переводит: Claude (Anthropic) или OpenAI. Распознавание речи всегда через OpenAI. */
type Engine = "claude" | "openai";
/**
 * Режим работы (переключатель на главном экране):
 * - subtitles: короткие куски, перевод дописывается строка за строкой в одно сообщение;
 * - phrases: кусок до паузы в речи — отдельное сообщение;
 * - sentences: куски ~20 с, каждое предложение — отдельное сообщение;
 * - summary: во время записи только распознавание, перевод всего текста после остановки.
 */
type Mode = "subtitles" | "phrases" | "sentences" | "summary";
const MODES: Mode[] = ["subtitles", "phrases", "sentences", "summary"];
type Settings = { showFinnish: boolean; translate: boolean; target: TargetCode; engine: Engine; mode: Mode };
const DEFAULT_SETTINGS: Settings = {
  showFinnish: true,
  translate: true,
  target: DEFAULT_TARGET,
  engine: "claude",
  mode: "sentences",
};

function readSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") as Partial<Settings>;
    const s: Settings = {
      showFinnish: raw.showFinnish !== false,
      translate: raw.translate !== false,
      target: findLanguage(raw.target).code,
      engine: raw.engine === "openai" ? "openai" : "claude",
      mode: MODES.includes(raw.mode as Mode) ? (raw.mode as Mode) : DEFAULT_SETTINGS.mode,
    };
    // Хотя бы что-то одно должно показываться.
    if (!s.translate) s.showFinnish = true;
    return s;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Показывать ли оригинальный (финский) текст сообщения. */
function showsFinnish(m: Message, settings: Settings): boolean {
  return Boolean(m.finnish) && (settings.showFinnish || !m.translation);
}

function messageToText(m: Message, settings: Settings): string {
  const lines: string[] = [];
  if (showsFinnish(m, settings)) lines.push(m.finnish);
  if (m.translation || m.error) lines.push(`${m.lang ?? "RU"}: ${m.translation || m.error}`);
  return lines.join("\n");
}

/** Подсказка про «Не беспокоить» скрыта навсегда (localStorage). */
const DND_TIP_KEY = "aufin.dndTipHidden";

function textStyle({ font, size }: FontChoice): React.CSSProperties {
  return { fontFamily: FONTS[font], fontSize: size, lineHeight: 1.5 };
}

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t));
}

function formatSeconds(total: number): string {
  const m = Math.floor(total / 60);
  const s = Math.floor(total % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function chatToText(messages: Message[], settings: Settings): string {
  return messages.map((m) => `[${m.time}]\n${messageToText(m, settings)}`).join("\n\n");
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Записи, которым уже скомандовали остановиться. */
const stopRequested = new WeakSet<MediaRecorder>();

function stopRecorder(recorder: MediaRecorder) {
  if (recorder.state === "inactive") return;
  stopRequested.add(recorder);
  recorder.stop();
}

export default function Translator() {
  const t = useT();
  // undefined: ещё проверяем вход; null: не вошёл.
  const [user, setUser] = useState<User | null | undefined>(supabaseConfigured ? undefined : null);

  useEffect(() => {
    if (!supabaseConfigured) return;
    const supabase = getSupabase();
    supabase.auth.getUser().then(({ data }) => setUser(data.user ?? null));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabaseConfigured) {
    return (
      <main className="flex flex-1 items-center justify-center p-6 text-center text-zinc-500">
        {t.welcome.notConfigured}
      </main>
    );
  }
  if (user === undefined) return null;
  if (!user) return <Welcome />;
  return (
    <Chat
      email={user.email ?? ""}
      onLogout={async () => {
        sessionStorage.removeItem(CHAT_KEY);
        await getSupabase().auth.signOut();
      }}
    />
  );
}

function Welcome() {
  const t = useT();
  return (
    <main className="flex flex-1 flex-col items-center p-6">
      <LanguageSwitcher className="self-end rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
      <div className="my-auto flex w-full max-w-sm flex-col gap-4 text-center">
        <h1 className="text-3xl font-semibold">AuFin</h1>
        <p className="text-lg text-zinc-600 dark:text-zinc-400">
          {t.welcome.lead}
        </p>
        <p className="text-sm text-zinc-500">{t.welcome.free}</p>
        <Link href="/signup" className="rounded-xl bg-zinc-900 py-3 text-lg font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
          {t.welcome.signup}
        </Link>
        <Link href="/login" className="rounded-xl border border-zinc-300 py-3 text-lg font-medium dark:border-zinc-700">
          {t.welcome.login}
        </Link>
      </div>
    </main>
  );
}

/**
 * Пауза: громкость заметно ниже средней громкости речи столько миллисекунд подряд.
 * Порог относительный: с постоянным порогом тихая речь считалась бы паузой, а в шумном
 * месте пауза не находилась бы никогда, и части резались бы посреди слова.
 */
const PAUSE_LEVEL = 0.35;
const PAUSE_MIN_RMS = 0.002;
const PAUSE_MS = 450;
const SHORT_PAUSE_MS = 200;
const MONITOR_MS = 100;
/** Средняя громкость считается примерно за последние 5 секунд. */
const LEVEL_SMOOTHING = MONITOR_MS / 5000;

/** Сколько последних символов оригинала отправлять для связности перевода. */
const CONTEXT_CHARS = 800;
/** Сколько раз повторить часть, если сервер ответил «слишком часто». */
const RATE_LIMIT_RETRIES = 2;

type PartResult =
  | {
      kind: "ok";
      finnish: string;
      translation: string;
      pairs?: { original: string; translation: string }[];
      error?: string;
      status?: TranslationStatus;
    }
  | { kind: "stop"; message: string; status?: TranslationStatus }
  | { kind: "error"; message: string };

function Chat({ email, onLogout }: { email: string; onLogout: () => void }) {
  const t = useT();
  const { fonts } = useUiSettings();
  const online = useOnline();
  const [messages, setMessages] = useState<Message[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [notice, setNotice] = useState("");
  const [showTip, setShowTip] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [status, setStatus] = useState<TranslationStatus | null>(null);

  const listRef = useRef<HTMLElement | null>(null);
  const lastTranslationRef = useRef<HTMLParagraphElement | null>(null);
  const messagesRef = useRef<Message[]>([]);

  // Состояние текущей записи (не вызывает перерисовку).
  const rec = useRef({
    stream: null as MediaStream | null,
    audioCtx: null as AudioContext | null,
    analyser: null as AnalyserNode | null,
    recorder: null as MediaRecorder | null,
    mimeType: undefined as string | undefined,
    monitor: null as ReturnType<typeof setInterval> | null,
    recordingId: "",
    messageId: "",
    startedAt: 0,
    segmentStartedAt: 0,
    silenceMs: 0,
    level: 0,
    stopping: false,
    aborted: false,
    inFlight: 0,
    gotText: false,
    gotError: false,
    queue: Promise.resolve() as Promise<void>,
    wakeLock: null as WakeLockSentinel | null,
    translate: true,
    target: DEFAULT_TARGET as string,
    engine: "claude" as Engine,
    mode: DEFAULT_SETTINGS.mode as Mode,
    lang: undefined as string | undefined,
    /** «Конспект»: распознанный текст всей записи и ход перевода после остановки. */
    summaryText: "",
    summaryStarted: false,
    summarizing: false,
  });

  // Чат живёт только в этой вкладке (sessionStorage): переживает обновление страницы,
  // но исчезает при закрытии.
  useEffect(() => {
    const saved = sessionStorage.getItem(CHAT_KEY);
    if (saved) {
      try {
        const restored = (JSON.parse(saved) as (Message & { russian?: string })[]).map(({ russian, ...m }) => ({
          ...m,
          translation: m.translation ?? russian ?? "",
          pending: false,
        }));
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restore chat once on mount
        setMessages(restored);
      } catch {
        sessionStorage.removeItem(CHAT_KEY);
      }
    }
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
    sessionStorage.setItem(CHAT_KEY, JSON.stringify(messages));
  }, [messages]);

  const followText = useFollowScroll(listRef, lastTranslationRef, messages.at(-1)?.id, messages);

  // Остаток минут: загружаем при входе.
  useEffect(() => {
    getSupabase()
      .rpc("translation_status")
      .then(({ data }) => {
        if (data) setStatus(data as TranslationStatus);
      });
  }, []);

  // Настройки этого устройства.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read localStorage once on mount
    setSettings(readSettings());
  }, []);

  function changeSettings(next: Settings) {
    if (!next.translate) next = { ...next, showFinnish: true };
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {}
  }

  // Подсказка про «Не беспокоить» видна сразу, пока её не скрыли навсегда.
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read localStorage once on mount
      if (!localStorage.getItem(DND_TIP_KEY)) setShowTip(true);
    } catch {
      // localStorage недоступен (приватный режим): подсказку не показываем.
    }
  }, []);

  const blocked = status !== null && !status.allowed;

  const flash = useCallback((text: string, ms = 3000) => {
    setNotice(text);
    setTimeout(() => setNotice(""), ms);
  }, []);

  const updateMessage = useCallback((id: string, change: (m: Message) => Message) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? change(m) : m)));
  }, []);

  /** Отправить одну часть записи на распознавание и перевод. */
  const sendPart = useCallback(
    async (blob: Blob, partSeconds: number): Promise<PartResult> => {
      const r = rec.current;
      const current = messagesRef.current.find((m) => m.id === r.messageId);
      const earlier = messagesRef.current.filter((m) => m.id !== r.messageId).slice(-3).map((m) => m.finnish);
      const context = [[...earlier, current?.finnish].filter(Boolean).join("\n").slice(-CONTEXT_CHARS)].filter(Boolean);

      const form = new FormData();
      form.append("audio", blob);
      form.append("recording_id", r.recordingId);
      form.append("seconds", String(partSeconds));
      form.append("context", JSON.stringify(context));
      // В «Конспекте» части только распознаются: перевод — после остановки.
      form.append("translate", r.translate && r.mode !== "summary" ? "1" : "0");
      if (r.mode === "sentences") form.append("split", "1");
      form.append("target", r.target);
      form.append("engine", r.engine);
      try {
        let res = await fetch("/api/translate", { method: "POST", body: form });
        // Накопилась очередь и сработал лимит частоты: ждём и повторяем, чтобы не потерять текст.
        for (let i = 0; res.status === 429 && i < RATE_LIMIT_RETRIES; i++) {
          const wait = Math.min(Number(res.headers.get("Retry-After")) || 5, 60);
          await new Promise((resolve) => setTimeout(resolve, wait * 1000));
          res = await fetch("/api/translate", { method: "POST", body: form });
        }
        if (res.status === 401) {
          onLogout();
          return { kind: "stop", message: currentT().api.sign_in };
        }
        const data = (await res.json()) as {
          finnish?: string;
          translation?: string;
          pairs?: { original: string; translation: string }[];
          error?: string;
          code?: ApiErrorCode;
          status?: TranslationStatus;
        };
        const errorText = (data.code && currentT().api[data.code]) || data.error;
        if (res.status === 402) {
          return { kind: "stop", message: blockedMessage(data.status?.reason ?? null, currentT()), status: data.status };
        }
        if (res.status === 413 && data.error === "too_long") {
          return { kind: "stop", message: currentT().chat.maxReached, status: data.status };
        }
        if (!res.ok) return { kind: "error", message: errorText || currentT().chat.serverError };
        return {
          kind: "ok",
          finnish: data.finnish ?? "",
          translation: data.translation ?? "",
          pairs: data.pairs,
          error: errorText,
          status: data.status,
        };
      } catch {
        return { kind: "error", message: currentT().chat.noServer };
      }
    },
    [onLogout],
  );

  /**
   * «Конспект»: перевод всего распознанного текста после остановки записи. Текст
   * уходит кусками по предложениям; каждый следующий кусок получает предыдущий
   * оригинал как контекст. Минуты за запись уже списаны: сервер переводит не больше
   * текста, чем помещается в оплаченную длину записи.
   */
  const translateSummary = useCallback(
    async (messageId: string, text: string) => {
      const r = rec.current;
      const chunks: string[] = [];
      for (const sentence of text.split(/(?<=[.!?…])\s+(?=\S)/u)) {
        const last = chunks.at(-1);
        if (last !== undefined && last.length + sentence.length + 1 <= SUMMARY_CHUNK_CHARS) {
          chunks[chunks.length - 1] = `${last} ${sentence}`;
        } else {
          // Очень длинное «предложение» без точек режем по длине.
          for (let i = 0; i < sentence.length; i += SUMMARY_CHUNK_CHARS) chunks.push(sentence.slice(i, i + SUMMARY_CHUNK_CHARS));
        }
      }
      let previous = "";
      for (const chunk of chunks) {
        const body = JSON.stringify({
          recording_id: r.recordingId,
          text: chunk,
          context: previous.slice(-1000),
          target: r.target,
          engine: r.engine,
        });
        let error = "";
        let translation = "";
        try {
          let res: Response | null = null;
          for (let attempt = 0; attempt <= RATE_LIMIT_RETRIES; attempt++) {
            res = await fetch("/api/summary", { method: "POST", headers: { "content-type": "application/json" }, body });
            if (res.status !== 429) break;
            const wait = Math.min(Number(res.headers.get("Retry-After")) || 5, 60);
            await new Promise((resolve) => setTimeout(resolve, wait * 1000));
          }
          if (res?.status === 401) {
            onLogout();
            return;
          }
          const data = (await res!.json()) as { translation?: string; code?: ApiErrorCode; error?: string };
          translation = data.translation ?? "";
          if (!res!.ok || !translation) error = (data.code && currentT().api[data.code]) || data.error || currentT().chat.partFailed;
        } catch {
          error = currentT().chat.noServer;
        }
        if (error) {
          rec.current.gotError = true;
          updateMessage(messageId, (m) => ({ ...m, error }));
          return;
        }
        updateMessage(messageId, (m) => ({ ...m, translation: [m.translation, translation].filter(Boolean).join(" ") }));
        previous = chunk;
      }
    },
    [onLogout, updateMessage],
  );

  const finishIfIdle = useCallback(() => {
    const r = rec.current;
    if (!r.stopping || r.inFlight !== 0 || r.recorder || r.summarizing) return;
    // «Конспект»: все части распознаны — переводим весь текст разом.
    if (r.mode === "summary" && r.translate && r.summaryText && !r.summaryStarted) {
      r.summaryStarted = true;
      r.summarizing = true;
      const messageId = r.messageId;
      updateMessage(messageId, (m) => ({ ...m, summarizing: true }));
      void translateSummary(messageId, r.summaryText).finally(() => {
        if (rec.current.messageId !== messageId) return;
        rec.current.summarizing = false;
        updateMessage(messageId, (m) => ({ ...m, summarizing: false }));
        finishIfIdle();
      });
      return;
    }
    if (!r.gotText && !r.gotError && !r.aborted) {
      setNotice(currentT().chat.noSpeech);
      setTimeout(() => setNotice(""), 5000);
    }
    updateMessage(r.messageId, (m) => ({ ...m, pending: false }));
    setMessages((prev) => prev.filter((m) => m.id !== r.messageId || m.finnish || m.error));
    setPhase("idle");
  }, [updateMessage, translateSummary]);

  const releaseAudio = useCallback(() => {
    const r = rec.current;
    if (r.monitor) clearInterval(r.monitor);
    r.monitor = null;
    r.stream?.getTracks().forEach((t) => t.stop());
    r.stream = null;
    void r.audioCtx?.close().catch(() => {});
    r.audioCtx = null;
    r.analyser = null;
    void r.wakeLock?.release().catch(() => {});
    r.wakeLock = null;
  }, []);

  /** Поставить часть в очередь: части обрабатываются строго по порядку. */
  const enqueue = useCallback(
    (blob: Blob, partSeconds: number) => {
      const r = rec.current;
      if (blob.size < 1000 || partSeconds < 0.5 || r.aborted) return;
      if (blob.size > MAX_AUDIO_BYTES) {
        flash(currentT().chat.partTooBig);
        return;
      }
      r.inFlight += 1;
      const messageId = r.messageId;
      r.queue = r.queue.then(async () => {
        if (rec.current.aborted) return;
        const result = await sendPart(blob, partSeconds);
        if (result.kind !== "error" && result.status) setStatus(result.status);
        if (result.kind === "ok") {
          if (result.finnish) {
            const r = rec.current;
            r.gotText = true;
            const failed = !result.translation && r.translate && r.mode !== "summary";
            const error = failed ? result.error || currentT().chat.partFailed : undefined;
            if (r.mode === "phrases" || r.mode === "sentences") {
              // Каждая фраза или предложение — отдельное сообщение перед строкой «Слушаю…».
              const time = new Date().toLocaleTimeString(currentT().locale, { hour: "2-digit", minute: "2-digit" });
              const pairs = result.pairs?.length
                ? result.pairs
                : [{ original: result.finnish, translation: result.translation }];
              const added: Message[] = pairs.map((pair, i) => ({
                id: crypto.randomUUID(),
                time,
                finnish: pair.original,
                translation: pair.translation,
                lang: r.lang,
                mode: r.mode,
                error: i === pairs.length - 1 ? error : undefined,
              }));
              setMessages((prev) => {
                const at = prev.findIndex((m) => m.id === messageId);
                return at < 0 ? [...prev, ...added] : [...prev.slice(0, at), ...added, ...prev.slice(at)];
              });
            } else {
              // Субтитры — новой строкой; конспект — сплошным текстом.
              const sep = r.mode === "subtitles" ? "\n" : " ";
              if (r.mode === "summary") r.summaryText = [r.summaryText, result.finnish].filter(Boolean).join(" ");
              updateMessage(messageId, (m) => ({
                ...m,
                finnish: [m.finnish, result.finnish].filter(Boolean).join(sep),
                translation: [m.translation, result.translation].filter(Boolean).join(sep),
                error: error ?? m.error,
              }));
            }
          }
        } else if (result.kind === "stop") {
          // Минуты закончились или достигнут предел: останавливаем запись, переведённое остаётся.
          rec.current.aborted = true;
          flash(result.message, 6000);
          stopRecording();
        } else {
          rec.current.gotError = true;
          updateMessage(messageId, (m) => ({ ...m, error: result.message }));
          flash(result.message);
        }
      }).finally(() => {
        rec.current.inFlight -= 1;
        finishIfIdle();
      });
    },
    // stopRecording объявлена ниже и стабильна (useCallback без зависимостей от состояния)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flash, sendPart, updateMessage, finishIfIdle],
  );

  /** Начать новую часть на том же микрофоне. */
  const startSegment = useCallback(() => {
    const r = rec.current;
    if (!r.stream) return;
    const recorder = new MediaRecorder(r.stream, {
      ...(r.mimeType ? { mimeType: r.mimeType } : {}),
      audioBitsPerSecond: 32000,
    });
    const chunks: Blob[] = [];
    const segmentStart = Date.now();
    let segmentEnd = 0;
    let stopped = false;
    let flushed = false;
    let done = false;

    // Часть отправляется, когда пришёл весь звук. Обычно последний кусок звука приходит
    // до события "stop", но Safari на iPhone иногда присылает его после: тогда ждём его.
    const finalize = () => {
      if (done) return;
      done = true;
      const blob = new Blob(chunks, { type: recorder.mimeType || r.mimeType || "audio/mp4" });
      enqueue(blob, ((segmentEnd || Date.now()) - segmentStart) / 1000);
      if (rec.current.recorder === recorder) {
        rec.current.recorder = null;
        if (rec.current.stopping) releaseAudio();
      }
      finishIfIdle();
    };
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
      if (stopRequested.has(recorder)) flushed = true;
      if (stopped) finalize();
    };
    recorder.onstop = () => {
      stopped = true;
      segmentEnd = segmentEnd || Date.now();
      if (flushed) finalize();
      else setTimeout(finalize, 1500);
    };
    recorder.start();
    r.recorder = recorder;
    r.segmentStartedAt = segmentStart;
    r.silenceMs = 0;
  }, [enqueue, finishIfIdle, releaseAudio]);

  /** Закончить текущую часть и сразу начать следующую. */
  const cutSegment = useCallback(() => {
    const r = rec.current;
    const old = r.recorder;
    try {
      startSegment();
    } catch {
      // Браузер не даёт вести две записи сразу: новую начинаем сразу после остановки старой.
      r.segmentStartedAt = Date.now();
      old?.addEventListener(
        "stop",
        () => {
          if (!rec.current.stopping) startSegment();
        },
        { once: true },
      );
    }
    if (old) stopRecorder(old);
  }, [startSegment]);

  function stopRecording() {
    const r = rec.current;
    if (r.stopping) return;
    r.stopping = true;
    if (r.monitor) clearInterval(r.monitor);
    r.monitor = null;
    const recorder = r.recorder;
    setPhase("processing");
    if (recorder && recorder.state !== "inactive") {
      // Микрофон отключается, когда весь звук последней части получен (см. finalize).
      stopRecorder(recorder);
    } else {
      releaseAudio();
      r.recorder = null;
      finishIfIdle();
    }
  }

  /** Раз в 100 мс: таймер, поиск паузы для нарезки, предел 30 минут. */
  const monitorTick = useCallback(() => {
    const r = rec.current;
    const now = Date.now();
    const total = (now - r.startedAt) / 1000;
    setSeconds(total);
    if (total >= MAX_RECORDING_SECONDS) {
      flash(currentT().chat.maxReached, 5000);
      stopRecording();
      return;
    }
    if (r.analyser) {
      const data = new Float32Array(r.analyser.fftSize);
      r.analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += v * v;
      const rms = Math.sqrt(sum / data.length);
      r.level += (rms - r.level) * LEVEL_SMOOTHING;
      const quiet = rms < Math.max(PAUSE_MIN_RMS, r.level * PAUSE_LEVEL);
      r.silenceMs = quiet ? r.silenceMs + MONITOR_MS : 0;
    }
    const segment = (now - r.segmentStartedAt) / 1000;
    const cut = MODE_SEGMENTS[r.mode];
    const pauseMs = segment >= cut.shortPause ? SHORT_PAUSE_MS : PAUSE_MS;
    if ((segment >= cut.min && r.silenceMs >= pauseMs) || segment >= cut.max) {
      cutSegment();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutSegment, flash]);

  async function start() {
    if (blocked) {
      flash(blockedMessage(status?.reason ?? null, currentT()), 5000);
      return;
    }
    if (!navigator.onLine) {
      flash(currentT().chat.noInternet);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      flash(currentT().chat.noRecorder);
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      flash(currentT().chat.noMic);
      return;
    }

    // Анализ громкости для поиска пауз. Если браузер не даст — режем просто по времени.
    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    try {
      audioCtx = new AudioContext();
      void audioCtx.resume();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
    } catch {
      audioCtx = null;
      analyser = null;
    }

    const id = crypto.randomUUID();
    const time = new Date().toLocaleTimeString(currentT().locale, { hour: "2-digit", minute: "2-digit" });
    const language = findLanguage(settings.target);
    setMessages((prev) => [
      ...prev,
      {
        id,
        time,
        finnish: "",
        translation: "",
        lang: settings.translate ? language.short : undefined,
        pending: true,
        mode: settings.mode,
      },
    ]);

    rec.current = {
      ...rec.current,
      stream,
      audioCtx,
      analyser,
      recorder: null,
      mimeType: pickMimeType(),
      recordingId: crypto.randomUUID(),
      messageId: id,
      startedAt: Date.now(),
      level: 0,
      stopping: false,
      aborted: false,
      inFlight: 0,
      gotText: false,
      gotError: false,
      queue: Promise.resolve(),
      translate: settings.translate,
      target: language.code,
      engine: settings.engine,
      mode: settings.mode,
      lang: settings.translate ? language.short : undefined,
      summaryText: "",
      summaryStarted: false,
      summarizing: false,
    };
    startSegment();
    followText();
    setSeconds(0);
    setPhase("recording");
    rec.current.monitor = setInterval(monitorTick, MONITOR_MS);
    void keepScreenOn();
    // Микрофон отключился (звонок, другое приложение): сохраняем и переводим записанное.
    stream.getAudioTracks().forEach((t) =>
      t.addEventListener("ended", () => {
        if (rec.current.stream === stream && !rec.current.stopping) {
          flash(currentT().chat.micLost, 5000);
          stopRecording();
        }
      }),
    );
  }

  /** Не давать экрану гаснуть, пока идёт запись (если браузер это умеет). */
  async function keepScreenOn() {
    const r = rec.current;
    if (!("wakeLock" in navigator) || r.wakeLock || !r.stream || r.stopping) return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (rec.current.stream && !rec.current.stopping) {
        rec.current.wakeLock = lock;
        lock.addEventListener("release", () => {
          if (rec.current.wakeLock === lock) rec.current.wakeLock = null;
        });
      } else {
        void lock.release();
      }
    } catch {
      // Браузер отказал (например, режим энергосбережения): запись идёт как обычно.
    }
  }

  // Свернули приложение или заблокировали экран во время записи: телефон отключает
  // микрофон, поэтому останавливаем запись и переводим то, что успели записать.
  // Вернулись в приложение: снова держим экран включённым.
  const onVisibility = useRef<() => void>(() => {});
  useEffect(() => {
    onVisibility.current = () => {
      const r = rec.current;
      if (!r.stream || r.stopping) return;
      if (document.visibilityState === "hidden") {
        flash(currentT().chat.hidden, 6000);
        stopRecording();
      } else {
        void keepScreenOn();
      }
    };
  });
  useEffect(() => {
    const handler = () => onVisibility.current();
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  }, []);

  useEffect(
    () => () => {
      const r = rec.current;
      if (r.monitor) clearInterval(r.monitor);
      r.stream?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  async function copyAll() {
    if (!messages.length) return;
    flash((await copyText(chatToText(messages, settings))) ? currentT().chat.copiedAll : currentT().chat.copyFailed);
  }

  function clearChat() {
    if (messages.length && !confirm(currentT().chat.clearConfirm)) return;
    setMessages([]);
  }

  const busy = phase !== "idle";

  return (
    <div className="mx-auto flex h-dvh w-full max-w-2xl flex-col">
      {settingsOpen && (
        <SettingsDialog settings={settings} onChange={changeSettings} onClose={() => setSettingsOpen(false)} />
      )}
      <Feedback open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      <header className="border-b border-zinc-200 px-4 pb-1.5 pt-3 dark:border-zinc-800">
        <div className="flex items-center justify-between gap-3">
          <h1 className="shrink-0 whitespace-nowrap text-lg font-semibold">
            AuFin{" "}
            <span className="font-normal text-zinc-500">
              {settings.translate && `→ ${findLanguage(settings.target).short}`}
            </span>
          </h1>
          <div className="flex min-w-0 items-center gap-1 text-sm">
            <span className="min-w-0 text-right font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
              {headerBalance(status, t)}
            </span>
            <AccountMenu
              email={email}
              status={status}
              onStatus={setStatus}
              busy={busy}
              onSettings={() => setSettingsOpen(true)}
              onFeedback={() => setFeedbackOpen(true)}
              onLogout={onLogout}
            />
          </div>
        </div>
        <div className="-mx-2 mt-1 flex flex-wrap justify-end gap-1 text-sm">
          <button onClick={copyAll} disabled={!messages.length} className="rounded-lg px-2 py-1.5 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800">
            {t.chat.copy}
          </button>
          <button onClick={clearChat} disabled={!messages.length || busy} className="rounded-lg px-2 py-1.5 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800">
            {t.chat.clear}
          </button>
        </div>
      </header>

      {blocked && phase === "idle" && (
        <div role="alert" className="bg-zinc-100 px-4 py-3 text-center text-sm text-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
          <p className="font-medium">{blockedMessage(status?.reason ?? null, t)}</p>
          {status?.reason !== "pass_daily_limit" && (
            <p className="mt-1 text-zinc-500">{t.chat.buySoon}</p>
          )}
        </div>
      )}

      {!online && (
        <div role="alert" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {t.chat.offlineBanner}
        </div>
      )}

      <main ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4 [overflow-anchor:none]">
        {messages.length === 0 && (
          <p className="mt-16 text-center text-zinc-500">
            {t.chat.emptySpeak}
            <br />
            {t.chat.emptyLive}
            <br />
            <span className="text-sm">{t.chat.emptyLimits}</span>
          </p>
        )}
        {messages.map((m, i) => (
          <article key={m.id} className="rounded-2xl bg-zinc-100 p-4 dark:bg-zinc-900">
            <p className="mb-2 text-xs text-zinc-500">{m.time}</p>
            {showsFinnish(m, settings) && (
              <p
                style={textStyle(fonts.original)}
                className={`whitespace-pre-line break-words ${m.translation ? "text-zinc-600 dark:text-zinc-400" : "text-zinc-900 dark:text-zinc-100"}`}
              >
                {m.finnish}
              </p>
            )}
            {m.translation && (
              <p
                ref={i === messages.length - 1 ? lastTranslationRef : undefined}
                style={textStyle(fonts.translation)}
                className={`break-words text-zinc-900 dark:text-zinc-100 ${showsFinnish(m, settings) ? "mt-2" : ""}`}
              >
                <span className="mr-1 text-xs font-semibold text-zinc-500">{m.lang ?? "RU"}</span>
                {m.mode === "subtitles" ? <SubtitleLines text={m.translation} /> : m.translation}
              </p>
            )}
            {m.pending && (
              <p className="mt-2 animate-pulse text-sm text-zinc-500">
                {m.summarizing
                  ? t.chat.summaryTranslating
                  : m.mode === "summary" && m.lang
                    ? t.chat.summaryListening
                    : m.finnish
                  ? m.lang
                    ? t.chat.translatingMore
                    : t.chat.transcribingMore
                  : m.lang
                    ? t.chat.listeningTranslation
                    : t.chat.listeningText}
              </p>
            )}
            {!m.pending && m.error && <p className="mt-2 text-sm text-red-600">{m.error}</p>}
          </article>
        ))}
      </main>

      <footer className="flex flex-col items-center gap-2 border-t border-zinc-200 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 dark:border-zinc-800">
        {showTip && (
          <div role="note" className="w-full rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <p>
              {t.chat.dndTip}
            </p>
            <div className="mt-1.5 flex justify-end gap-3 text-xs font-medium">
              <button onClick={() => setShowTip(false)} className="hover:underline">
                {t.chat.tipOk}
              </button>
              <button
                onClick={() => {
                  try {
                    localStorage.setItem(DND_TIP_KEY, "1");
                  } catch {}
                  setShowTip(false);
                }}
                className="hover:underline"
              >
                {t.chat.tipNever}
              </button>
            </div>
          </div>
        )}
        <div role="radiogroup" aria-label={t.chat.modeTitle} className="grid w-full grid-cols-4 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900">
          {MODES.map((mode) => (
            <button
              key={mode}
              role="radio"
              aria-checked={settings.mode === mode}
              disabled={busy}
              onClick={() => changeSettings({ ...settings, mode })}
              className={`rounded-lg px-1 py-1.5 text-xs leading-tight font-medium transition disabled:opacity-50 ${
                settings.mode === mode
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-100"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              {t.chat.modes[mode]}
            </button>
          ))}
        </div>
        <div className="min-h-5 text-center text-sm text-zinc-500" aria-live="polite">
          {notice ||
            (phase === "recording"
              ? t.chat.recording(formatSeconds(seconds), formatSeconds(MAX_RECORDING_SECONDS))
              : phase === "processing"
                ? t.chat.processing
                : t.chat.modeHints[settings.mode])}
        </div>
        <button
          onClick={phase === "recording" ? stopRecording : start}
          disabled={phase === "processing" || ((!online || blocked) && phase !== "recording")}
          aria-label={phase === "recording" ? t.chat.stop : t.chat.start}
          className={`flex h-20 w-20 items-center justify-center rounded-full text-white shadow-lg transition active:scale-95 disabled:opacity-50 ${
            phase === "recording" ? "animate-pulse bg-red-600" : "bg-zinc-900 dark:bg-zinc-100 dark:text-zinc-900"
          }`}
        >
          {phase === "recording" ? (
            <svg viewBox="0 0 24 24" className="h-8 w-8" fill="currentColor" aria-hidden><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
          ) : phase === "processing" ? (
            <svg viewBox="0 0 24 24" className="h-8 w-8 animate-spin" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M12 3a9 9 0 1 0 9 9" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          )}
        </button>
      </footer>
    </div>
  );
}

/** Субтитры: последняя строка яркая, предыдущие приглушены. */
function SubtitleLines({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((line, i) => (
        <span key={i} className={`block ${i === lines.length - 1 ? "" : "text-zinc-500 dark:text-zinc-400"}`}>
          {line}
        </span>
      ))}
    </>
  );
}

function SettingsDialog({
  settings,
  onChange,
  onClose,
}: {
  settings: Settings;
  onChange: (s: Settings) => void;
  onClose: () => void;
}) {
  const t = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const row = "flex items-center justify-between gap-4 py-3";
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 shadow-xl sm:rounded-2xl dark:bg-zinc-900"
      >
        <div className="mb-1 flex items-center justify-between">
          <h2 id="settings-title" className="text-lg font-semibold">
            {t.settings.title}
          </h2>
          <button
            onClick={onClose}
            className="rounded-full bg-violet-200 px-4 py-1.5 text-sm font-medium text-violet-900 transition hover:bg-violet-300 dark:bg-violet-300 dark:hover:bg-violet-200"
          >
            {t.settings.done}
          </button>
        </div>
        <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
          <label className={row}>
            <span>{t.interfaceLanguage}</span>
            <LanguageSwitcher className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
          </label>
          <label className={row}>
            <span>
              {t.settings.translation}
              <span className="block text-xs text-zinc-500">{t.settings.translationHint}</span>
            </span>
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0"
              checked={settings.translate}
              onChange={(e) => onChange({ ...settings, translate: e.target.checked })}
            />
          </label>
          <label className={`${row} ${settings.translate ? "" : "opacity-50"}`}>
            <span>
              {t.settings.engine}
              <span className="block text-xs text-zinc-500">{t.settings.engineHint}</span>
            </span>
            <select
              className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
              value={settings.engine}
              disabled={!settings.translate}
              onChange={(e) => onChange({ ...settings, engine: e.target.value === "openai" ? "openai" : "claude" })}
            >
              <option value="claude">Claude</option>
              <option value="openai">OpenAI</option>
            </select>
          </label>
          <label className={`${row} ${settings.translate ? "" : "opacity-50"}`}>
            <span>{t.settings.target}</span>
            <select
              className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
              value={settings.target}
              disabled={!settings.translate}
              onChange={(e) => onChange({ ...settings, target: findLanguage(e.target.value).code })}
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className={`${row} ${settings.translate ? "" : "opacity-50"}`}>
            <span>
              {t.settings.original}
              <span className="block text-xs text-zinc-500">
                {settings.translate ? t.settings.originalHint : t.settings.originalRequired}
              </span>
            </span>
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0"
              checked={settings.showFinnish}
              disabled={!settings.translate}
              onChange={(e) => onChange({ ...settings, showFinnish: e.target.checked })}
            />
          </label>
        </div>
        <FontSettings />
        <p className="mt-3 text-xs text-zinc-500">
          {t.settings.note}
        </p>
      </div>
    </div>
  );
}
