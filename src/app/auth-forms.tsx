"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { Turnstile, TURNSTILE_SITE_KEY } from "./turnstile";

const input =
  "rounded-xl border border-zinc-300 bg-white px-4 py-3 text-lg text-zinc-900 outline-none focus:border-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-300";
const button =
  "rounded-xl bg-zinc-900 py-3 text-lg font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";
const link = "text-zinc-900 underline underline-offset-4 dark:text-zinc-100";

const MIN_PASSWORD = 8;

function errorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "invalid_credentials":
      return "Неверная почта или пароль.";
    case "email_not_confirmed":
      return "Почта не подтверждена. Откройте письмо и перейдите по ссылке.";
    case "user_already_exists":
    case "email_exists":
      return "Аккаунт с этой почтой уже есть. Войдите.";
    case "weak_password":
      return `Слишком простой пароль. Нужно не меньше ${MIN_PASSWORD} символов.`;
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "Слишком много попыток. Подождите немного и попробуйте снова.";
    case "same_password":
      return "Новый пароль совпадает со старым.";
    case "email_address_invalid":
      return "Неверный адрес почты.";
    case "captcha_failed":
      return "Проверка «я не робот» не пройдена. Попробуйте ещё раз.";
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
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(linkError ? "Ссылка устарела или уже использована. Войдите или запросите новую." : "");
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
      setError(errorText(error.code, "Не удалось войти. Попробуйте ещё раз."));
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <Shell title="Вход">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <input className={input} type="email" autoComplete="email" required placeholder="Почта" aria-label="Почта" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className={input} type="password" autoComplete="current-password" required placeholder="Пароль" aria-label="Пароль" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Turnstile onToken={setCaptcha} resetKey={captchaReset} />
        <Message kind="error" text={error} />
        <button className={button} disabled={busy || needCaptcha}>{busy ? "Вхожу…" : "Войти"}</button>
      </form>
      <p className="text-center text-sm"><Link className={link} href="/forgot-password">Забыли пароль?</Link></p>
      <p className="text-center text-sm text-zinc-500">Нет аккаунта? <Link className={link} href="/signup">Зарегистрироваться</Link></p>
    </Shell>
  );
}

export function SignupForm() {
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
      setError(`Пароль должен быть не короче ${MIN_PASSWORD} символов.`);
      return;
    }
    if (password !== password2) {
      setError("Пароли не совпадают.");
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
      setError(errorText(error.code, "Не удалось зарегистрироваться. Попробуйте ещё раз."));
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <Shell title="Проверьте почту">
        <p className="text-center text-zinc-600 dark:text-zinc-400">
          Мы отправили письмо на <b>{email.trim()}</b>. Откройте его и нажмите ссылку, чтобы подтвердить почту.
          После этого у вас будет 5 бесплатных переводов.
        </p>
        <p className="text-center text-sm text-zinc-500">Письма нет? Проверьте папку «Спам».</p>
        <p className="text-center text-sm"><Link className={link} href="/login">Ко входу</Link></p>
      </Shell>
    );
  }

  return (
    <Shell title="Регистрация">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <input className={input} type="email" autoComplete="email" required placeholder="Почта" aria-label="Почта" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className={input} type="password" autoComplete="new-password" required placeholder={`Пароль (от ${MIN_PASSWORD} символов)`} aria-label="Пароль" value={password} onChange={(e) => setPassword(e.target.value)} />
        <input className={input} type="password" autoComplete="new-password" required placeholder="Повторите пароль" aria-label="Повторите пароль" value={password2} onChange={(e) => setPassword2(e.target.value)} />
        <Turnstile onToken={setCaptcha} resetKey={captchaReset} />
        <Message kind="error" text={error} />
        <button className={button} disabled={busy || needCaptcha}>{busy ? "Регистрирую…" : "Зарегистрироваться"}</button>
      </form>
      <p className="text-center text-sm text-zinc-500">5 переводов бесплатно после подтверждения почты (один раз на почтовый ящик).</p>
      <p className="text-center text-sm text-zinc-500">Уже есть аккаунт? <Link className={link} href="/login">Войти</Link></p>
    </Shell>
  );
}

export function ForgotPasswordForm() {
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
      setError(errorText(error.code, "Не удалось отправить письмо. Попробуйте ещё раз."));
      return;
    }
    setSent(true);
  }

  return (
    <Shell title="Восстановление пароля">
      {sent ? (
        <p className="text-center text-zinc-600 dark:text-zinc-400">
          Если аккаунт с почтой <b>{email.trim()}</b> существует, мы отправили на неё ссылку для смены пароля.
        </p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <input className={input} type="email" autoComplete="email" required placeholder="Почта" aria-label="Почта" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Turnstile onToken={setCaptcha} resetKey={captchaReset} />
          <Message kind="error" text={error} />
          <button className={button} disabled={busy || needCaptcha}>{busy ? "Отправляю…" : "Прислать ссылку"}</button>
        </form>
      )}
      <p className="text-center text-sm"><Link className={link} href="/login">Ко входу</Link></p>
    </Shell>
  );
}

export function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < MIN_PASSWORD) {
      setError(`Пароль должен быть не короче ${MIN_PASSWORD} символов.`);
      return;
    }
    if (password !== password2) {
      setError("Пароли не совпадают.");
      return;
    }
    setBusy(true);
    const { error } = await getSupabase().auth.updateUser({ password });
    setBusy(false);
    if (error) {
      setError(
        error.code === "session_not_found" || error.name === "AuthSessionMissingError"
          ? "Ссылка устарела. Запросите восстановление пароля ещё раз."
          : errorText(error.code, "Не удалось сменить пароль. Попробуйте ещё раз."),
      );
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <Shell title="Новый пароль">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <input className={input} type="password" autoComplete="new-password" required placeholder={`Новый пароль (от ${MIN_PASSWORD} символов)`} aria-label="Новый пароль" value={password} onChange={(e) => setPassword(e.target.value)} />
        <input className={input} type="password" autoComplete="new-password" required placeholder="Повторите пароль" aria-label="Повторите пароль" value={password2} onChange={(e) => setPassword2(e.target.value)} />
        <Message kind="error" text={error} />
        <button className={button} disabled={busy}>{busy ? "Сохраняю…" : "Сохранить пароль"}</button>
      </form>
    </Shell>
  );
}
