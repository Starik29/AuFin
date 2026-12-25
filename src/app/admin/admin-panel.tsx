"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { mapToMinutes, minutesToUnits, withMinutes } from "@/lib/legacy-units";
import { getSupabase } from "@/lib/supabase/client";

type Overview = {
  users_total: number;
  users_today: number;
  users_7d: number;
  active_today: number;
  active_7d: number;
  minutes_today: number;
  minutes_7d: number;
  minutes_total: number;
  audio_minutes_today: number;
  audio_minutes_total: number;
  minutes_by_source_today: Record<string, number>;
  minutes_by_source_total: Record<string, number>;
  days: { day: string; users: number; minutes: number }[];
  settings: { trial_minutes_new: number; pass_daily_minutes: number; daily_reset_hour: number };
  next_reset: string;
};

type Account = {
  id: string;
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  confirmed: boolean;
  is_manager: boolean;
  is_admin: boolean;
  is_blocked: boolean;
  trial_minutes: number;
  pack_minutes: number;
  pass_until: string | null;
  pass_daily_minutes: number;
  daily_free_minutes: number;
  note: string | null;
  minutes_today: number;
  daily_used_minutes: number;
  minutes_total: number;
};

type FeedbackItem = { id: number; created_at: string; message: string; is_read: boolean; email: string };

/** Старая база отдаёт шаги по 2 минуты, см. legacy-units.ts. */
type LegacyOverview = Overview & { by_source_today: Record<string, number>; by_source_total: Record<string, number> };

function readOverview(raw: LegacyOverview): Overview {
  return {
    ...withMinutes(raw, { minutes_today: "units_today", minutes_7d: "units_7d", minutes_total: "units_total" }),
    minutes_by_source_today: raw.minutes_by_source_today ?? mapToMinutes(raw.by_source_today),
    minutes_by_source_total: raw.minutes_by_source_total ?? mapToMinutes(raw.by_source_total),
    days: raw.days.map((d) => withMinutes(d, { minutes: "units" })),
    settings: withMinutes(raw.settings, { trial_minutes_new: "trial_units_new", pass_daily_minutes: "pass_daily_cap" }),
  };
}

const readAccount = (a: Account): Account =>
  withMinutes(a, {
    trial_minutes: "trial_remaining",
    pack_minutes: "pack_balance",
    pass_daily_minutes: "pass_daily_cap",
    daily_free_minutes: "daily_free_units",
    minutes_today: "units_today",
    daily_used_minutes: "daily_used_today",
    minutes_total: "units_total",
  });

const SOURCE_NAMES: Record<string, string> = {
  daily: "суточные бесплатные",
  trial: "разовые бесплатные",
  pass: "пропуск",
  pack: "пакет",
  admin: "без лимита",
};

const ERRORS: Record<string, string> = {
  forbidden: "Нет прав управляющего.",
  not_found: "Аккаунт не найден.",
  cannot_block_self: "Нельзя заблокировать свой аккаунт.",
  target_not_found: "Аккаунт с такой почтой не найден или почта не подтверждена.",
  same_account: "Это ваш аккаунт.",
  feedback_not_found: "Отзыв не найден.",
};

function errorText(message: string | undefined): string {
  if (!message) return "Ошибка.";
  for (const [key, text] of Object.entries(ERRORS)) if (message.includes(key)) return text;
  return "Ошибка: " + message;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("ru-RU", {
    timeZone: "Europe/Helsinki",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;

const card = "rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800";
const input =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";
const button =
  "rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";
const ghost = "rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700";

export default function AdminPanel() {
  const [state, setState] = useState<"loading" | "signed_out" | "forbidden" | "ready">("loading");
  const [myId, setMyId] = useState("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [notice, setNotice] = useState("");

  const flash = useCallback((text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(""), 4000);
  }, []);

  const loadOverview = useCallback(async () => {
    const { data, error } = await getSupabase().rpc("admin_overview");
    if (error) {
      setState(error.message.includes("forbidden") ? "forbidden" : "ready");
      if (!error.message.includes("forbidden")) flash(errorText(error.message));
      return;
    }
    setOverview(readOverview(data as LegacyOverview));
    setState("ready");
  }, [flash]);

  useEffect(() => {
    getSupabase()
      .auth.getUser()
      .then(({ data }) => {
        if (!data.user) {
          setState("signed_out");
          return;
        }
        setMyId(data.user.id);
        void loadOverview();
      });
  }, [loadOverview]);

  if (state === "loading") {
    return <Shell>Загрузка…</Shell>;
  }
  if (state === "signed_out" || state === "forbidden") {
    return (
      <Shell>
        <p>{state === "signed_out" ? "Войдите в аккаунт." : "Эта страница только для управляющего."}</p>
        <Link href={state === "signed_out" ? "/login" : "/"} className={`${button} mt-4 inline-block`}>
          {state === "signed_out" ? "Войти" : "К переводчику"}
        </Link>
      </Shell>
    );
  }

  return (
    <Shell>
      {notice && (
        <div role="status" className="fixed inset-x-0 top-3 z-10 mx-auto w-fit rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white shadow dark:bg-zinc-100 dark:text-zinc-900">
          {notice}
        </div>
      )}
      {overview && <Stats o={overview} onRefresh={loadOverview} />}
      <FeedbackList flash={flash} />
      <Accounts myId={myId} flash={flash} onChanged={loadOverview} />
      {overview && <Settings o={overview} flash={flash} onChanged={loadOverview} />}
      <Transfer flash={flash} />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-16">
      <header className="sticky top-0 z-[5] -mx-4 mb-4 flex items-center justify-between border-b border-zinc-200 bg-white/90 px-4 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
        <h1 className="text-lg font-semibold">Управление</h1>
        <Link href="/" className="text-sm text-zinc-500 hover:underline">
          ← К переводчику
        </Link>
      </header>
      <div className="flex flex-col gap-6">{children}</div>
    </main>
  );
}

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className={card}>
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-zinc-500">{sub}</div>}
    </div>
  );
}

/* ---------- Статистика ---------- */

function Stats({ o, onRefresh }: { o: Overview; onRefresh: () => void }) {
  const sources = (rec: Record<string, number>) =>
    Object.entries(rec)
      .map(([k, v]) => `${SOURCE_NAMES[k] ?? k}: ${v} мин`)
      .join(", ") || "—";

  return (
    <Section title="Статистика" action={<button onClick={onRefresh} className="text-sm text-zinc-500 hover:underline">Обновить</button>}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Аккаунтов" value={o.users_total} sub={`новых: сегодня ${o.users_today}, за 7 дней ${o.users_7d}`} />
        <Stat label="Активных сегодня" value={o.active_today} sub={`за 7 дней: ${o.active_7d}`} />
        <Stat label="Списано минут сегодня" value={o.minutes_today} sub={`за 7 дней: ${o.minutes_7d}`} />
        <Stat label="Списано минут всего" value={o.minutes_total} sub={`записано звука: ${o.audio_minutes_total} мин`} />
      </div>
      <div className="mt-3 space-y-1 text-sm text-zinc-600 dark:text-zinc-400">
        <p>Сегодня по источникам: {sources(o.minutes_by_source_today)}</p>
        <p>Всего по источникам: {sources(o.minutes_by_source_total)}</p>
        <p>Записано звука сегодня: {o.audio_minutes_today} мин. Следующее обнуление: {formatDate(o.next_reset)}</p>
      </div>
      <div className={`${card} mt-3 overflow-x-auto p-0`}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 font-medium">Сутки</th>
              <th className="px-4 py-2 text-right font-medium">Новых аккаунтов</th>
              <th className="px-4 py-2 text-right font-medium">Списано минут</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {o.days.map((d) => (
              <tr key={d.day} className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="px-4 py-1.5">{d.day}</td>
                <td className="px-4 py-1.5 text-right">{d.users}</td>
                <td className="px-4 py-1.5 text-right">{d.minutes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

/* ---------- Отзывы ---------- */

function FeedbackList({ flash }: { flash: (t: string) => void }) {
  const [data, setData] = useState<{ unread: number; items: FeedbackItem[] } | null>(null);
  const [failed, setFailed] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabase().rpc("admin_feedback");
    if (error) {
      setFailed(errorText(error.message));
      return;
    }
    setFailed("");
    setData(data as { unread: number; items: FeedbackItem[] });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load once on mount
    void load();
  }, [load]);

  async function setRead(item: FeedbackItem) {
    const { error } = await getSupabase().rpc("admin_feedback_set_read", { p_id: item.id, p_read: !item.is_read });
    if (error) flash(errorText(error.message));
    else await load();
  }

  return (
    <Section
      title={data?.unread ? `Отзывы (новых: ${data.unread})` : "Отзывы"}
      action={<button onClick={load} className="text-sm text-zinc-500 hover:underline">Обновить</button>}
    >
      {failed && <p className="text-sm text-red-700 dark:text-red-400">Не удалось загрузить отзывы. {failed}</p>}
      {!failed && data === null && <p className="text-sm text-zinc-500">Загрузка…</p>}
      {data?.items.length === 0 && <p className="text-sm text-zinc-500">Отзывов пока нет.</p>}
      <div className="flex max-h-[32rem] flex-col gap-2 overflow-y-auto">
        {data?.items.map((f) => (
          <article key={f.id} className={card}>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
              {!f.is_read && <Badge tone="green">новый</Badge>}
              <a href={`mailto:${f.email}`} className="break-all hover:underline">
                {f.email}
              </a>
              <span>· {formatDate(f.created_at)}</span>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">{f.message}</p>
            <button onClick={() => setRead(f)} className="mt-2 text-xs text-zinc-500 hover:underline">
              {f.is_read ? "Отметить непрочитанным" : "Отметить прочитанным"}
            </button>
          </article>
        ))}
      </div>
    </Section>
  );
}

/* ---------- Аккаунты ---------- */

function Accounts({ myId, flash, onChanged }: { myId: string; flash: (t: string) => void; onChanged: () => void }) {
  const [search, setSearch] = useState("");
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(
    async (q: string) => {
      const { data, error } = await getSupabase().rpc("admin_users", { p_search: q.trim() });
      if (error) flash(errorText(error.message));
      else setAccounts((data as Account[]).map(readAccount));
    },
    [flash],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(search), 300);
    return () => clearTimeout(t);
  }, [search, load]);

  return (
    <Section title="Аккаунты">
      <input
        className={input}
        placeholder="Поиск по почте"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Поиск по почте"
      />
      <div className="mt-3 flex flex-col gap-2">
        {accounts === null && <p className="text-sm text-zinc-500">Загрузка…</p>}
        {accounts?.length === 0 && <p className="text-sm text-zinc-500">Ничего не найдено.</p>}
        {accounts?.map((a) => (
          <AccountRow
            key={a.id}
            a={a}
            isMe={a.id === myId}
            open={openId === a.id}
            onToggle={() => setOpenId(openId === a.id ? null : a.id)}
            onSaved={() => {
              setOpenId(null);
              void load(search);
              onChanged();
            }}
            flash={flash}
          />
        ))}
      </div>
    </Section>
  );
}

function Badge({ children, tone = "zinc" }: { children: React.ReactNode; tone?: "zinc" | "red" | "green" | "amber" }) {
  const tones = {
    zinc: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
    red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
    green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
    amber: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  };
  return <span className={`rounded-md px-1.5 py-0.5 text-xs ${tones[tone]}`}>{children}</span>;
}

function AccountRow({
  a,
  isMe,
  open,
  onToggle,
  onSaved,
  flash,
}: {
  a: Account;
  isMe: boolean;
  open: boolean;
  onToggle: () => void;
  onSaved: () => void;
  flash: (t: string) => void;
}) {
  const passActive = a.pass_until && new Date(a.pass_until) > new Date();
  const balance = [
    a.daily_free_minutes > 0 && `сутки: ${a.daily_free_minutes - a.daily_used_minutes} из ${a.daily_free_minutes} мин`,
    a.trial_minutes > 0 && `разовые: ${a.trial_minutes} мин`,
    passActive && `пропуск до ${formatDate(a.pass_until)}`,
    a.pack_minutes > 0 && `пакет: ${a.pack_minutes} мин`,
  ].filter(Boolean);

  return (
    <div className={card}>
      <button onClick={onToggle} className="w-full text-left" aria-expanded={open}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 break-all font-medium">{a.email}</span>
          {isMe && <Badge>это вы</Badge>}
          {a.is_manager && <Badge tone="green">управляющий</Badge>}
          {a.is_admin && <Badge tone="green">без лимита</Badge>}
          {a.is_blocked && <Badge tone="red">заблокирован</Badge>}
          {!a.confirmed && <Badge tone="amber">почта не подтверждена</Badge>}
        </div>
        <div className="mt-1 text-xs text-zinc-500">
          {a.note && <span className="mr-2">«{a.note}»</span>}
          Сегодня {a.minutes_today} мин · всего {a.minutes_total} мин · вход: {formatDate(a.last_sign_in_at)} · создан:{" "}
          {formatDate(a.created_at)}
        </div>
        <div className="mt-0.5 text-xs text-zinc-500">{balance.join(" · ") || (a.is_admin ? "" : "минут нет")}</div>
      </button>
      {open && <AccountEditor a={a} isMe={isMe} onSaved={onSaved} flash={flash} />}
    </div>
  );
}

function AccountEditor({ a, isMe, onSaved, flash }: { a: Account; isMe: boolean; onSaved: () => void; flash: (t: string) => void }) {
  const [daily, setDaily] = useState(String(a.daily_free_minutes));
  const [trial, setTrial] = useState(String(a.trial_minutes));
  const [pack, setPack] = useState(String(a.pack_minutes));
  const [passDays, setPassDays] = useState("");
  const [unlimited, setUnlimited] = useState(a.is_admin);
  const [blocked, setBlocked] = useState(a.is_blocked);
  const [note, setNote] = useState(a.note ?? "");
  const [saving, setSaving] = useState(false);

  async function save() {
    const changes: Record<string, unknown> = {};
    const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
    if (num(daily) !== a.daily_free_minutes) changes.daily_minutes = num(daily);
    if (num(trial) !== a.trial_minutes) changes.trial_minutes = num(trial);
    if (num(pack) !== a.pack_minutes) {
      changes.pack_minutes = num(pack);
      changes.pack_units = minutesToUnits(num(pack)); // старая база
    }
    if (passDays.trim() !== "") changes.pass_days = num(passDays);
    if (unlimited !== a.is_admin) changes.is_admin = unlimited;
    if (blocked !== a.is_blocked) changes.is_blocked = blocked;
    if (note.trim() !== (a.note ?? "")) changes.note = note.trim();
    if (!Object.keys(changes).length) {
      flash("Ничего не изменено.");
      return;
    }
    setSaving(true);
    const { error } = await getSupabase().rpc("admin_update_user", { p_user: a.id, p_changes: changes });
    setSaving(false);
    if (error) {
      flash(errorText(error.message));
      return;
    }
    flash("Сохранено.");
    onSaved();
  }

  const label = "flex flex-col gap-1 text-sm";
  return (
    <div className="mt-3 grid gap-3 border-t border-zinc-200 pt-3 sm:grid-cols-2 dark:border-zinc-800">
      <label className={label}>
        Суточные бесплатные минуты (0 — нет)
        <input className={input} inputMode="numeric" value={daily} onChange={(e) => setDaily(e.target.value)} />
      </label>
      <label className={label}>
        Разовые бесплатные минуты (остаток)
        <input className={input} inputMode="numeric" value={trial} onChange={(e) => setTrial(e.target.value)} />
      </label>
      <label className={label}>
        Минуты пакета (остаток)
        <input className={input} inputMode="numeric" value={pack} onChange={(e) => setPack(e.target.value)} />
      </label>
      <label className={label}>
        Пропуск на N дней от сейчас (0 — снять, пусто — не менять)
        <input className={input} inputMode="numeric" value={passDays} onChange={(e) => setPassDays(e.target.value)} placeholder={a.pass_until ? `сейчас до ${formatDate(a.pass_until)}` : "нет пропуска"} />
      </label>
      <label className={`${label} sm:col-span-2`}>
        Заметка
        <input className={input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="например: блогер, тестировщик" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} />
        Без лимита
      </label>
      <label className={`flex items-center gap-2 text-sm ${isMe ? "opacity-50" : ""}`}>
        <input type="checkbox" checked={blocked} disabled={isMe} onChange={(e) => setBlocked(e.target.checked)} />
        Заблокирован {isMe && "(нельзя для себя)"}
      </label>
      <div className="sm:col-span-2">
        <button onClick={save} disabled={saving} className={button}>
          {saving ? "Сохраняю…" : "Сохранить"}
        </button>
      </div>
    </div>
  );
}

/* ---------- Лимиты и обнуление ---------- */

function Settings({ o, flash, onChanged }: { o: Overview; flash: (t: string) => void; onChanged: () => void }) {
  const [trialNew, setTrialNew] = useState(String(o.settings.trial_minutes_new));
  const [passCap, setPassCap] = useState(String(o.settings.pass_daily_minutes));
  const [resetHour, setResetHour] = useState(o.settings.daily_reset_hour);
  const [saving, setSaving] = useState(false);

  async function save() {
    const changes: Record<string, number> = {};
    const tn = Math.max(0, Math.floor(Number(trialNew) || 0));
    const pc = Math.max(1, Math.floor(Number(passCap) || 1));
    if (tn !== o.settings.trial_minutes_new) changes.trial_minutes_new = tn;
    if (pc !== o.settings.pass_daily_minutes) {
      changes.pass_daily_minutes = pc;
      changes.pass_daily_cap = minutesToUnits(pc); // старая база
    }
    if (resetHour !== o.settings.daily_reset_hour) changes.daily_reset_hour = resetHour;
    if (!Object.keys(changes).length) {
      flash("Ничего не изменено.");
      return;
    }
    setSaving(true);
    const { error } = await getSupabase().rpc("admin_update_settings", { p_changes: changes });
    setSaving(false);
    if (error) {
      flash(errorText(error.message));
      return;
    }
    flash("Настройки сохранены.");
    onChanged();
  }

  const label = "flex flex-col gap-1 text-sm";
  return (
    <Section title="Лимиты и время обнуления">
      <div className={`${card} grid gap-3 sm:grid-cols-3`}>
        <label className={label}>
          Бесплатных минут новым аккаунтам
          <input className={input} inputMode="numeric" value={trialNew} onChange={(e) => setTrialNew(e.target.value)} />
        </label>
        <label className={label}>
          Минут в день по пропуску (для всех)
          <input className={input} inputMode="numeric" value={passCap} onChange={(e) => setPassCap(e.target.value)} />
        </label>
        <label className={label}>
          Обнуление суточных лимитов (время Хельсинки)
          <select className={input} value={resetHour} onChange={(e) => setResetHour(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {hour(h)}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-zinc-500 sm:col-span-3">
          Время обнуления действует для суточных бесплатных минут и дневного лимита пропусков. Следующее обнуление:{" "}
          {formatDate(o.next_reset)}. Бесплатные минуты новым аккаунтам — только для тех, кто зарегистрируется после
          изменения.
        </p>
        <div className="sm:col-span-3">
          <button onClick={save} disabled={saving} className={button}>
            {saving ? "Сохраняю…" : "Сохранить"}
          </button>
        </div>
      </div>
    </Section>
  );
}

/* ---------- Передача полномочий ---------- */

function Transfer({ flash }: { flash: (t: string) => void }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [target, setTarget] = useState<string | null>(null); // найденный аккаунт, ждёт подтверждения

  /** Сначала проверяем, что аккаунт есть, и только потом спрашиваем подтверждение. */
  async function check(e: React.FormEvent) {
    e.preventDefault();
    const wanted = email.trim().toLowerCase();
    if (!wanted || busy) return;
    setBusy(true);
    setError("");
    const { data, error } = await getSupabase().rpc("admin_users", { p_search: wanted });
    setBusy(false);
    if (error) {
      setError(errorText(error.message));
      return;
    }
    const account = (data as Account[]).find((a) => a.email?.toLowerCase() === wanted);
    if (!account) setError("Пользователь с такой почтой не зарегистрирован. Полномочия не переданы.");
    else if (!account.confirmed) setError("Этот пользователь ещё не подтвердил почту. Полномочия не переданы.");
    else if (account.is_manager) setError("Это ваш аккаунт: вы уже управляющий.");
    else setTarget(account.email);
  }

  /** База ещё раз проверяет получателя сама (admin_transfer_manager). */
  async function transfer() {
    if (!target || busy) return;
    setBusy(true);
    const { error } = await getSupabase().rpc("admin_transfer_manager", { p_email: target });
    setBusy(false);
    setTarget(null);
    if (error) {
      setError(errorText(error.message));
      return;
    }
    flash(`Полномочия переданы: ${target}.`);
    setTimeout(() => router.push("/"), 2000);
  }

  return (
    <Section title="Передача полномочий">
      <div className={card}>
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
          Управляющий всегда один. После передачи эта страница станет доступна только новому управляющему. Передать
          полномочия можно только зарегистрированному пользователю, который подтвердил почту.
        </p>
        <form onSubmit={check} className="flex flex-col gap-2 sm:flex-row">
          <input
            className={input}
            type="email"
            placeholder="почта нового управляющего"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setError("");
            }}
            aria-label="Почта нового управляющего"
          />
          <button type="submit" disabled={busy || !email.trim()} className={`${ghost} whitespace-nowrap text-red-700 disabled:opacity-50 dark:text-red-400`}>
            {busy && !target ? "Проверяю…" : "Передать полномочия"}
          </button>
        </form>
        {error && (
          <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
      {target && <TransferDialog email={target} busy={busy} onConfirm={transfer} onCancel={() => setTarget(null)} />}
    </Section>
  );
}

function TransferDialog({
  email,
  busy,
  onConfirm,
  onCancel,
}: {
  email: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onCancel();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40 p-4" onClick={() => !busy && onCancel()}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="transfer-title"
        aria-describedby="transfer-text"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white p-5 text-zinc-900 shadow-xl dark:bg-zinc-900 dark:text-zinc-100"
      >
        <h2 id="transfer-title" className="text-lg font-semibold">
          Вы уверены?
        </h2>
        <div id="transfer-text" className="mt-2 space-y-2 text-sm">
          <p>
            Полномочия управляющего получит <strong className="break-all">{email}</strong>.
          </p>
          <p>Вы сразу потеряете доступ к этой странице. Вернуть его сможет только новый управляющий.</p>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button autoFocus onClick={onCancel} disabled={busy} className={ghost}>
            Отмена
          </button>
          <button onClick={onConfirm} disabled={busy} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
            {busy ? "Передаю…" : "Да, передать"}
          </button>
        </div>
      </div>
    </div>
  );
}
