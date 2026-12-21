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
import { MAX_RECORDING_SECONDS } from "@/lib/config";
import { balanceLabel, blockedMessage, type TranslationStatus } from "@/lib/status";
import { getSupabase } from "@/lib/supabase/client";
import { supabaseConfigured } from "@/lib/supabase/env";

type Message = {
  id: string;
  time: string;
  finnish: string;
  russian: string;
  error?: string;
};

type Phase = "idle" | "recording" | "processing";

const CHAT_KEY = "aufin.chat";

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t));
}

function formatSeconds(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function chatToText(messages: Message[]): string {
  return messages
    .map((m) => [`[${m.time}]`, `FI: ${m.finnish}`, `RU: ${m.russian || m.error || ""}`].join("\n"))
    .join("\n\n");
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export default function Translator() {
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
        Не настроено подключение к Supabase: проверьте переменные в Vercel.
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
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-4 text-center">
        <h1 className="text-3xl font-semibold">AuFin</h1>
        <p className="text-lg text-zinc-600 dark:text-zinc-400">
          Скажите фразу по-фински и получите текст с переводом на русский.
        </p>
        <p className="text-sm text-zinc-500">5 переводов бесплатно после регистрации.</p>
        <Link href="/signup" className="rounded-xl bg-zinc-900 py-3 text-lg font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
          Зарегистрироваться
        </Link>
        <Link href="/login" className="rounded-xl border border-zinc-300 py-3 text-lg font-medium dark:border-zinc-700">
          Войти
        </Link>
      </div>
    </main>
  );
}

function Chat({ email, onLogout }: { email: string; onLogout: () => void }) {
  const online = useOnline();
  const [messages, setMessages] = useState<Message[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState<TranslationStatus | null>(null);
  const startedAtRef = useRef(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<Message[]>([]);

  // Чат живёт только в этой вкладке (sessionStorage): переживает обновление страницы,
  // но исчезает при закрытии.
  useEffect(() => {
    const saved = sessionStorage.getItem(CHAT_KEY);
    if (saved) {
      try {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restore chat once on mount
        setMessages(JSON.parse(saved) as Message[]);
      } catch {
        sessionStorage.removeItem(CHAT_KEY);
      }
    }
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
    sessionStorage.setItem(CHAT_KEY, JSON.stringify(messages));
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Баланс переводов: загружаем при входе.
  useEffect(() => {
    getSupabase()
      .rpc("translation_status")
      .then(({ data }) => {
        if (data) setStatus(data as TranslationStatus);
      });
  }, []);

  const blocked = status !== null && !status.allowed;

  const flash = useCallback((text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(""), 2500);
  }, []);

  const stopTimer = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
  };

  const send = useCallback(
    async (blob: Blob) => {
      setPhase("processing");
      const form = new FormData();
      form.append("audio", blob);
      form.append("context", JSON.stringify(messagesRef.current.slice(-5).map((m) => m.finnish)));
      form.append("seconds", String((Date.now() - startedAtRef.current) / 1000));
      const time = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
      try {
        const res = await fetch("/api/translate", {
          method: "POST",
          body: form,
        });
        if (res.status === 401) {
          onLogout();
          return;
        }
        const data = (await res.json()) as {
          finnish?: string;
          russian?: string;
          error?: string;
          status?: TranslationStatus;
        };
        if (data.status) setStatus(data.status);
        if (res.status === 402) {
          flash(blockedMessage(data.status?.reason ?? null));
          return;
        }
        if (!res.ok) {
          flash(data.error || "Ошибка сервера.");
          return;
        }
        if (!data.finnish) {
          flash("Речь не распознана. Попробуйте ещё раз.");
          return;
        }
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            time,
            finnish: data.finnish ?? "",
            russian: data.russian ?? "",
            error: data.error,
          },
        ]);
      } catch {
        flash("Нет связи с сервером.");
      } finally {
        setPhase("idle");
      }
    },
    [flash, onLogout],
  );

  const stop = useCallback(() => {
    stopTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }, []);

  async function start() {
    if (blocked) {
      flash(blockedMessage(status?.reason ?? null));
      return;
    }
    if (!navigator.onLine) {
      flash("Нет подключения к интернету.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      flash("Этот браузер не умеет записывать звук.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      flash("Нет доступа к микрофону. Разрешите его в настройках браузера.");
      return;
    }
    const mimeType = pickMimeType();
    const recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      audioBitsPerSecond: 32000,
    });
    chunksRef.current = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || "audio/mp4" });
      if (blob.size < 1000) {
        setPhase("idle");
        flash("Запись слишком короткая.");
        return;
      }
      void send(blob);
    };
    recorderRef.current = recorder;
    recorder.start(1000);
    startedAtRef.current = Date.now();
    setSeconds(0);
    setPhase("recording");
    timerRef.current = setInterval(() => {
      setSeconds((s) => {
        if (s + 1 >= MAX_RECORDING_SECONDS) stop();
        return s + 1;
      });
    }, 1000);
  }

  useEffect(() => () => stopTimer(), []);

  async function copyAll() {
    if (!messages.length) return;
    flash((await copyText(chatToText(messages))) ? "Чат скопирован" : "Не удалось скопировать");
  }

  async function copyOne(m: Message) {
    flash((await copyText(`FI: ${m.finnish}\nRU: ${m.russian}`)) ? "Скопировано" : "Не удалось скопировать");
  }

  function clearChat() {
    if (messages.length && !confirm("Очистить чат? Переводы будут удалены.")) return;
    setMessages([]);
  }

  return (
    <div className="mx-auto flex h-dvh w-full max-w-2xl flex-col">
      <header className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <h1 className="text-lg font-semibold">AuFin <span className="hidden font-normal text-zinc-500 sm:inline">FI → RU</span></h1>
        <div className="flex gap-1 whitespace-nowrap text-sm">
          <button onClick={copyAll} disabled={!messages.length} className="rounded-lg px-2 py-1.5 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800">
            Копировать всё
          </button>
          <button onClick={clearChat} disabled={!messages.length} className="rounded-lg px-2 py-1.5 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800">
            Очистить
          </button>
          <Link href="/buy" className="rounded-lg px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800">
            Купить
          </Link>
          <button onClick={onLogout} className="rounded-lg px-2 py-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800" title="Выйти">
            Выйти
          </button>
        </div>
      </header>

      <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-1.5 text-xs text-zinc-500 dark:border-zinc-800">
        <span className="truncate" title={email}>{email}</span>
        <span className="whitespace-nowrap">{balanceLabel(status)}</span>
      </div>

      {blocked && (
        <div role="alert" className="bg-zinc-100 px-4 py-3 text-center text-sm text-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
          <p className="font-medium">{blockedMessage(status?.reason ?? null)}</p>
          {status?.reason !== "pass_daily_limit" && (
            <Link href="/buy" className="mt-2 inline-block rounded-lg bg-zinc-900 px-4 py-1.5 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
              Купить переводы
            </Link>
          )}
        </div>
      )}

      {!online && (
        <div role="alert" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Нет подключения к интернету. Запись и перевод недоступны, чат сохранён.
        </div>
      )}

      <main className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <p className="mt-16 text-center text-zinc-500">
            Нажмите на микрофон и говорите по-фински.
            <br />
            Нажмите ещё раз, чтобы получить перевод.
          </p>
        )}
        {messages.map((m) => (
          <article key={m.id} className="rounded-2xl bg-zinc-100 p-4 dark:bg-zinc-900">
            <div className="mb-2 flex items-center justify-between text-xs text-zinc-500">
              <span>{m.time}</span>
              <button onClick={() => copyOne(m)} className="rounded px-2 py-0.5 hover:bg-zinc-200 dark:hover:bg-zinc-800">
                Копировать
              </button>
            </div>
            <p className="text-zinc-600 dark:text-zinc-400"><span className="mr-1 text-xs font-semibold">FI</span>{m.finnish}</p>
            {m.russian ? (
              <p className="mt-2 text-lg text-zinc-900 dark:text-zinc-100"><span className="mr-1 text-xs font-semibold text-zinc-500">RU</span>{m.russian}</p>
            ) : (
              <p className="mt-2 text-sm text-red-600">{m.error || "Перевод не получен."}</p>
            )}
          </article>
        ))}
        <div ref={bottomRef} />
      </main>

      <footer className="flex flex-col items-center gap-2 border-t border-zinc-200 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 dark:border-zinc-800">
        <div className="h-5 text-sm text-zinc-500" aria-live="polite">
          {notice ||
            (phase === "recording"
              ? `Запись ${formatSeconds(seconds)} / ${formatSeconds(MAX_RECORDING_SECONDS)}`
              : phase === "processing"
                ? "Распознаю и перевожу…"
                : "")}
        </div>
        <button
          onClick={phase === "recording" ? stop : start}
          disabled={phase === "processing" || ((!online || blocked) && phase !== "recording")}
          aria-label={phase === "recording" ? "Остановить запись и перевести" : "Начать запись"}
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
