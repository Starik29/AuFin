"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Dictionary } from "@/lib/i18n";
import { minuteRows, type MinuteRow, type TranslationStatus, type UsedUnits } from "@/lib/status";
import { getSupabase } from "@/lib/supabase/client";
import { useT } from "@/lib/ui-settings";

/** Пастельный цвет полоски для каждого вида минут. */
const BAR: Record<MinuteRow["kind"], string> = {
  daily: "bg-emerald-200 dark:bg-emerald-400/70",
  trial: "bg-violet-200 dark:bg-violet-400/70",
  pass: "bg-sky-200 dark:bg-sky-400/70",
  pack: "bg-amber-200 dark:bg-amber-400/70",
};

function rowTitle(row: MinuteRow, t: Dictionary): string {
  if (row.kind !== "pass") return t.account[row.kind];
  const until = new Date(row.until).toLocaleString(t.locale, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  return t.account.pass(until);
}

/** Сколько минут (в шагах по 2) уже потрачено из бесплатных и из пакета (нужно для «из скольки»). */
async function loadUsedUnits(): Promise<UsedUnits | null> {
  const count = (source: "trial" | "pack") =>
    getSupabase().from("usage_events").select("id", { count: "exact", head: true }).eq("source", source);
  const [trial, pack] = await Promise.all([count("trial"), count("pack")]);
  if (trial.error || pack.error || trial.count === null || pack.count === null) return null;
  return { trial: trial.count, pack: pack.count };
}

/** Круглый значок аккаунта в шапке; по нажатию раскрывается меню. */
export default function AccountMenu({
  email,
  status,
  onStatus,
  busy,
  onSettings,
  onFeedback,
  onLogout,
}: {
  email: string;
  status: TranslationStatus | null;
  onStatus: (s: TranslationStatus) => void;
  /** Идёт запись или перевод: уходить со страницы и менять настройки нельзя. */
  busy: boolean;
  onSettings: () => void;
  onFeedback: () => void;
  onLogout: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState<UsedUnits | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const letter = (email.trim()[0] ?? "?").toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggle() {
    setOpen(!open);
    if (open) return;
    // При каждом открытии показываем свежий остаток.
    getSupabase()
      .rpc("translation_status")
      .then(({ data }) => {
        if (data) onStatus(data as TranslationStatus);
      });
    loadUsedUnits().then((units) => {
      if (units) setUsed(units);
    });
  }

  function choose(action: () => void) {
    setOpen(false);
    action();
  }

  const avatar = "flex items-center justify-center rounded-full bg-violet-200 font-semibold text-violet-900 dark:bg-violet-300";
  const item =
    "flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-violet-50 disabled:opacity-40 dark:hover:bg-white/5";
  const rows = minuteRows(status, used);

  return (
    <div ref={rootRef} className="relative ml-1 shrink-0">
      <button
        ref={buttonRef}
        onClick={toggle}
        aria-expanded={open}
        aria-controls="account-menu"
        aria-label={t.account.title}
        title={email}
        className={`${avatar} h-9 w-9 text-base ring-violet-100 transition hover:ring-4 dark:ring-violet-900 ${open ? "ring-4" : ""}`}
      >
        {letter}
      </button>

      {open && (
        <div
          id="account-menu"
          role="region"
          aria-label={t.account.title}
          className="absolute right-0 top-full z-10 mt-2 max-h-[calc(100dvh-80px)] w-80 max-w-[calc(100vw-32px)] overflow-y-auto whitespace-normal rounded-3xl bg-violet-50 p-3 text-zinc-800 shadow-xl ring-1 ring-violet-100 dark:bg-[#26233a] dark:text-zinc-100 dark:ring-white/10"
        >
          <div className="flex flex-col items-center gap-2 px-2 pb-4 pt-3">
            <span aria-hidden="true" className={`${avatar} h-16 w-16 text-3xl`}>
              {letter}
            </span>
            <span className="max-w-full break-all text-center text-sm font-medium">{email}</span>
          </div>

          <section className="rounded-2xl bg-white p-4 dark:bg-white/5">
            <h2 className="text-xs text-zinc-500 dark:text-zinc-400">{t.account.minutesLeft}</h2>
            {status?.is_admin ? (
              <p className="mt-1 text-sm font-medium">{t.status.unlimited}</p>
            ) : rows.length > 0 ? (
              <ul className="mt-2 space-y-3">
                {rows.map((row) => (
                  <li key={row.kind}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                      <span>{rowTitle(row, t)}</span>
                      <span className="font-semibold tabular-nums">
                        {row.total === null ? t.account.left(row.left) : t.account.leftOf(row.left, row.total)}
                      </span>
                    </div>
                    {row.total !== null && (
                      <div aria-hidden="true" className="mt-1.5 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
                        <div
                          className={`h-full rounded-full ${BAR[row.kind]}`}
                          style={{ width: `${row.total > 0 ? Math.min(100, (row.left / row.total) * 100) : 0}%` }}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm font-medium">{status ? t.account.none : "…"}</p>
            )}
          </section>

          <div className="mt-2 divide-y divide-violet-50 overflow-hidden rounded-2xl bg-white dark:divide-white/5 dark:bg-white/5">
            {status?.is_manager &&
              (busy ? (
                <button disabled className={item}>
                  <Icon name="admin" />
                  {t.chat.admin}
                </button>
              ) : (
                <Link href="/admin" className={item}>
                  <Icon name="admin" />
                  {t.chat.admin}
                </Link>
              ))}
            <button onClick={() => choose(onSettings)} disabled={busy} className={item}>
              <Icon name="settings" />
              {t.chat.settings}
            </button>
            <button onClick={() => choose(onFeedback)} disabled={busy} className={item}>
              <Icon name="feedback" />
              {t.feedback.title}
            </button>
            <button onClick={() => choose(onLogout)} disabled={busy} className={item}>
              <Icon name="logout" />
              {t.chat.logout}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const ICONS = {
  admin: {
    color: "bg-amber-100 text-amber-800 dark:bg-amber-200",
    path: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  },
  settings: {
    color: "bg-sky-100 text-sky-800 dark:bg-sky-200",
    path: "M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
  },
  feedback: {
    color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-200",
    path: "M20 15a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9Z",
  },
  logout: {
    color: "bg-rose-100 text-rose-800 dark:bg-rose-200",
    path: "M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9",
  },
};

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${ICONS[name].color}`}>
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={ICONS[name].path} />
      </svg>
    </span>
  );
}
