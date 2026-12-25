"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Dictionary } from "@/lib/i18n";
import { useT } from "@/lib/ui-settings";
import { getSupabase } from "@/lib/supabase/client";
import { Turnstile, TURNSTILE_SITE_KEY } from "./turnstile";

const input =
  "rounded-xl border border-zinc-300 bg-white px-4 py-3 text-lg text-zinc-900 outline-none focus:border-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-300";
const button =
  "rounded-xl bg-zinc-900 py-3 text-lg font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";
const link = "text-zinc-900 underline underline-offset-4 dark:text-zinc-100";

const MIN_PASSWORD = 8;

function errorText(t: Dictionary, code: string | undefined, fallback: string): string {
  switch (code) {
    case "invalid_credentials":
      return t.auth.errors.credentials;
    case "email_not_confirmed":
      return t.auth.errors.notConfirmed;
    case "user_already_exists":
    case "email_exists":
      return t.auth.errors.exists;
    case "weak_password":
      return t.auth.errors.weak(MIN_PASSWORD);
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return t.auth.errors.rateLimit;
    case "same_password":
      return t.auth.errors.samePassword;
    case "email_address_invalid":
      return t.auth.errors.badEmail;
    case "captcha_failed":
      return t.auth.errors.captcha;
    default:
      return fallback;
  }
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-4">
        <Link href="/" className="text-center text-3xl font-semibold">
          AuFin
        </Link>
        <h1 className="text-center text-xl text-zinc-600 dark:text-zinc-400">{title}</h1>
        {children}
      </div>
    </main>
  );
}

function Message({ kind, text }: { kind: "error" | "ok"; text: string }) {
  if (!text) return null;
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`text-center text-sm ${kind === "error" ? "text-red-600" : "text-green-700 dark:text-green-400"}`}>
      {text}
    </p>
  );
}

export function LoginForm({ linkError }: { linkError: boolean }) {
  const t = useT();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // null: формой ещё не пользовались, показываем ошибку ссылки из письма.
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const needCaptcha = Boolean(TURNSTILE_SITE_KEY) && !captcha;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await getSupabase().auth.signInWithPassword({
      email: email.trim(),
      password,
      options: { captchaToken: captcha || undefined },
    });
    setBusy(false);
    setCaptchaReset((n) => n + 1);
    if (error) {
      setError(errorText(t, error.code, t.auth.errors.login));
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <Shell title={t.auth.loginTitle}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <input className={input} type="email" autoComplete="email" required placeholder={t.auth.email} aria-label={t.auth.email} value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className={input} type="password" autoComplete="current-password" required placeholder={t.auth.password} aria-label={t.auth.password} value={password} onChange={(e) => setPassword(e.target.value)} />
        <Turnstile onToken={setCaptcha} resetKey={captchaReset} />
        <Message kind="error" text={error ?? (linkError ? t.auth.errors.linkExpired : "")} />
        <button className={button} disabled={busy || needCaptcha}>{busy ? t.auth.loggingIn : t.auth.login}</button>
      </form>
      <p className="text-center text-sm"><Link className={link} href="/forgot-password">{t.auth.forgot}</Link></p>
      <p className="text-center text-sm text-zinc-500">{t.auth.noAccount} <Link className={link} href="/signup">{t.auth.signup}</Link></p>
    </Shell>
  );
}

export function SignupForm() {
  const t = useT();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const needCaptcha = Boolean(TURNSTILE_SITE_KEY) && !captcha;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < MIN_PASSWORD) {
      setError(t.auth.errors.short(MIN_PASSWORD));
      return;
    }
    if (password !== password2) {
      setError(t.auth.errors.mismatch);
      return;
    }
    setBusy(true);
    const { error } = await getSupabase().auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/confirm?next=/`,
        captchaToken: captcha || undefined,
      },
    });
    setBusy(false);
    setCaptchaReset((n) => n + 1);
    if (error) {
      setError(errorText(t, error.code, t.auth.errors.signup));
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <Shell title={t.auth.checkEmailTitle}>
        <p className="text-center text-zinc-600 dark:text-zinc-400">
          {t.auth.sentBefore} <b>{email.trim()}</b>. {t.auth.sentAfter}
        </p>
        <p className="text-center text-sm text-zinc-500">{t.auth.noLetter}</p>
        <p className="text-center text-sm"><Link className={link} href="/login">{t.auth.toLogin}</Link></p>
      </Shell>
    );
  }

  return (
    <Shell title={t.auth.signupTitle}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <input className={input} type="email" autoComplete="email" required placeholder={t.auth.email} aria-label={t.auth.email} value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className={input} type="password" autoComplete="new-password" required placeholder={t.auth.passwordMin(MIN_PASSWORD)} aria-label={t.auth.password} value={password} onChange={(e) => setPassword(e.target.value)} />
        <input className={input} type="password" autoComplete="new-password" required placeholder={t.auth.repeatPassword} aria-label={t.auth.repeatPassword} value={password2} onChange={(e) => setPassword2(e.target.value)} />
        <Turnstile onToken={setCaptcha} resetKey={captchaReset} />
        <Message kind="error" text={error} />
        <button className={button} disabled={busy || needCaptcha}>{busy ? t.auth.signingUp : t.auth.signup}</button>
      </form>
      <p className="text-center text-sm text-zinc-500">{t.auth.freeAfterConfirm}</p>
      <p className="text-center text-sm text-zinc-500">{t.auth.haveAccount} <Link className={link} href="/login">{t.auth.login}</Link></p>
    </Shell>
  );
}

export function ForgotPasswordForm() {
  const t = useT();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const needCaptcha = Boolean(TURNSTILE_SITE_KEY) && !captcha;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await getSupabase().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/confirm?next=/reset-password`,
      captchaToken: captcha || undefined,
    });
    setBusy(false);
    setCaptchaReset((n) => n + 1);
    if (error) {
      setError(errorText(t, error.code, t.auth.errors.send));
      return;
    }
    setSent(true);
  }

  return (
    <Shell title={t.auth.recoverTitle}>
      {sent ? (
        <p className="text-center text-zinc-600 dark:text-zinc-400">
          {t.auth.recoverSent(email.trim())}
        </p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <input className={input} type="email" autoComplete="email" required placeholder={t.auth.email} aria-label={t.auth.email} value={email} onChange={(e) => setEmail(e.target.value)} />
          <Turnstile onToken={setCaptcha} resetKey={captchaReset} />
          <Message kind="error" text={error} />
          <button className={button} disabled={busy || needCaptcha}>{busy ? t.auth.sending : t.auth.sendLink}</button>
        </form>
      )}
      <p className="text-center text-sm"><Link className={link} href="/login">{t.auth.toLogin}</Link></p>
    </Shell>
  );
}

export function ResetPasswordForm() {
  const t = useT();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < MIN_PASSWORD) {
      setError(t.auth.errors.short(MIN_PASSWORD));
      return;
    }
    if (password !== password2) {
      setError(t.auth.errors.mismatch);
      return;
    }
    setBusy(true);
    const { error } = await getSupabase().auth.updateUser({ password });
    setBusy(false);
    if (error) {
      setError(
        error.code === "session_not_found" || error.name === "AuthSessionMissingError"
          ? t.auth.errors.resetExpired
          : errorText(t, error.code, t.auth.errors.change),
      );
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <Shell title={t.auth.newPasswordTitle}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <input className={input} type="password" autoComplete="new-password" required placeholder={t.auth.newPasswordMin(MIN_PASSWORD)} aria-label={t.auth.newPassword} value={password} onChange={(e) => setPassword(e.target.value)} />
        <input className={input} type="password" autoComplete="new-password" required placeholder={t.auth.repeatPassword} aria-label={t.auth.repeatPassword} value={password2} onChange={(e) => setPassword2(e.target.value)} />
        <Message kind="error" text={error} />
        <button className={button} disabled={busy}>{busy ? t.auth.saving : t.auth.save}</button>
      </form>
    </Shell>
  );
}
