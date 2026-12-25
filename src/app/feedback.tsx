"use client";

import { useEffect, useState } from "react";
import type { Dictionary } from "@/lib/i18n";
import { currentT, useT } from "@/lib/ui-settings";
import { getSupabase } from "@/lib/supabase/client";

/** Совпадает с проверкой в базе (submit_feedback). */
const MAX_LENGTH = 2000;

function errorText(message: string, t: Dictionary): string {
  if (message.includes("feedback_limit")) return t.feedback.errorLimit;
  if (message.includes("feedback_too_long")) return t.feedback.errorTooLong(MAX_LENGTH);
  return t.feedback.errorOther;
}

/** Кнопка «Отзыв» и окно с формой. Черновик остаётся, если окно закрыли не отправив. */
export default function Feedback({ disabled }: { disabled?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={disabled}
        className="shrink-0 rounded-md px-1.5 py-0.5 underline underline-offset-2 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800"
      >
        {t.feedback.title}
      </button>
      {open && <FeedbackDialog draft={draft} onDraft={setDraft} onClose={() => setOpen(false)} />}
    </>
  );
}

function FeedbackDialog({
  draft,
  onDraft,
  onClose,
}: {
  draft: string;
  onDraft: (text: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const message = draft.trim();
    if (!message || sending) return;
    setSending(true);
    setError("");
    const { error } = await getSupabase().rpc("submit_feedback", { p_message: message });
    setSending(false);
    if (error) {
      setError(errorText(error.message, currentT()));
      return;
    }
    onDraft("");
    setSent(true);
  }

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 text-base text-zinc-900 shadow-xl sm:rounded-2xl dark:bg-zinc-900 dark:text-zinc-100"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="feedback-title" className="text-lg font-semibold">
            {t.feedback.title}
          </h2>
          <button onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
            {t.feedback.close}
          </button>
        </div>
        {sent ? (
          <p role="status" className="py-4">
            {t.feedback.thanks}
          </p>
        ) : (
          <form onSubmit={send}>
            <textarea
              autoFocus
              rows={5}
              maxLength={MAX_LENGTH}
              value={draft}
              disabled={sending}
              onChange={(e) => onDraft(e.target.value)}
              placeholder={t.feedback.placeholder}
              aria-label={t.feedback.label}
              className="w-full resize-none rounded-lg border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
            />
            {error && (
              <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <p className="mt-2 text-xs text-zinc-500">{t.feedback.privacy}</p>
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="mt-3 w-full rounded-lg bg-zinc-900 px-3 py-2.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {sending ? t.feedback.sending : t.feedback.send}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
