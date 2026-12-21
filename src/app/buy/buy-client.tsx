"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PRODUCTS, formatPrice, type Product, type ProductId } from "@/lib/products";
import { balanceLabel, type TranslationStatus } from "@/lib/status";
import { getSupabase } from "@/lib/supabase/client";
import { supabaseConfigured } from "@/lib/supabase/env";

type Result = "success" | "cancel" | null;

export default function BuyClient({ result }: { result: Result }) {
  // undefined: ещё проверяем вход; null: не вошёл.
  const [signedIn, setSignedIn] = useState<boolean | undefined>(supabaseConfigured ? undefined : false);
  const [status, setStatus] = useState<TranslationStatus | null>(null);
  const [busy, setBusy] = useState<ProductId | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!supabaseConfigured) return;
    const supabase = getSupabase();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function load(attempt: number, before: string | null) {
      const { data } = await supabase.rpc("translation_status");
      if (cancelled || !data) return;
      const next = data as TranslationStatus;
      setStatus(next);
      // После оплаты Stripe сообщает серверу через несколько секунд: обновляем баланс,
      // пока он не изменится (до ~30 секунд).
      const label = balanceLabel(next);
      if (result === "success" && attempt < 10 && (before === null || label === before)) {
        timer = setTimeout(() => load(attempt + 1, before ?? label), 3000);
      }
    }

    supabase.auth.getUser().then(({ data }) => {
      if (cancelled) return;
      setSignedIn(Boolean(data.user));
      if (data.user) load(0, null);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [result]);

  async function buy(product: Product) {
    setBusy(product.id);
    setError("");
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product: product.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (data.url) {
        window.location.assign(data.url);
        return;
      }
      setError(data.error ?? "Не удалось открыть оплату.");
    } catch {
      setError("Нет связи с сервером. Проверьте интернет.");
    }
    setBusy(null);
  }

  const packs = PRODUCTS.filter((p) => p.kind === "pack");
  const passes = PRODUCTS.filter((p) => p.kind === "pass");

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 p-6">
      <div className="flex items-center justify-between">
        <Link href="/" className="text-2xl font-semibold">AuFin</Link>
        <Link href="/" className="text-sm text-zinc-500 underline underline-offset-4">К переводчику</Link>
      </div>
      <h1 className="text-xl font-medium">Купить переводы</h1>

      {result === "success" && (
        <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-200">
          Оплата прошла. Переводы зачисляются в течение минуты.
        </p>
      )}
      {result === "cancel" && (
        <p role="status" className="rounded-xl bg-zinc-100 px-4 py-3 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
          Оплата отменена, деньги не списаны.
        </p>
      )}

      {signedIn === false && (
        <p className="text-zinc-600 dark:text-zinc-400">
          Чтобы купить переводы, <Link href="/login" className="underline underline-offset-4">войдите</Link> или{" "}
          <Link href="/signup" className="underline underline-offset-4">зарегистрируйтесь</Link>.
        </p>
      )}

      {signedIn && (
        <>
          {status && <p className="text-sm text-zinc-500">Сейчас: {balanceLabel(status)}</p>}

          <Section title="Пакеты" note="Переводы не сгорают. Тратятся после бесплатных и пропуска.">
            {packs.map((p) => (
              <ProductRow key={p.id} product={p} busy={busy} onBuy={buy} />
            ))}
          </Section>

          <Section title="Пропуска" note="До 100 переводов в день (по времени Хельсинки), пока действует пропуск. Новый пропуск продлевает текущий.">
            {passes.map((p) => (
              <ProductRow key={p.id} product={p} busy={busy} onBuy={buy} />
            ))}
          </Section>

          {error && <p role="alert" className="text-center text-sm text-red-600">{error}</p>}
          <p className="text-xs text-zinc-500">Оплата через Stripe: карта, Apple Pay, Google Pay, MobilePay. Разовая покупка, без подписки.</p>
        </>
      )}
    </main>
  );
}

function Section({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-medium">{title}</h2>
      {children}
      <p className="text-xs text-zinc-500">{note}</p>
    </section>
  );
}

function ProductRow({ product, busy, onBuy }: { product: Product; busy: ProductId | null; onBuy: (p: Product) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-4 py-3 dark:border-zinc-800">
      <div>
        <p className="font-medium">{product.title}</p>
        <p className="text-sm text-zinc-500">{product.description}</p>
      </div>
      <button
        onClick={() => onBuy(product)}
        disabled={busy !== null}
        className="whitespace-nowrap rounded-xl bg-zinc-900 px-4 py-2 font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
      >
        {busy === product.id ? "…" : formatPrice(product.priceCents)}
      </button>
    </div>
  );
}
