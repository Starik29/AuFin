# AuFin — notes for Claude

@AGENTS.md

## Working rule (every agent, every task)
The owner works on this project from several devices and chats. This file is the
shared memory between them, so keep it true:
1. Before starting: `git fetch`, read this file from the latest `main`, then check
   it against what changed since (recent commits on `main`, open pull requests,
   supabase/migrations). If something here is out of date, correct it first.
2. While working: when a change alters behaviour, settings, the database,
   environment variables or a decision, update this file in the same pull request,
   including "Status" below.
3. If the code and this file disagree, the code shows what is live. Fix the file,
   or ask the owner if it is unclear which one is intended.
4. Work that is not pushed to GitHub is invisible to other chats: push it to a
   branch before finishing.

## Status (checked against the repository on 2026-12-28)
Done and on `main`: accounts, minute billing, free/daily/promo minutes, long
recordings, four modes, choice of translator (Claude / OpenAI), interface in four
languages, fonts, account menu, feedback, manager page, abuse limits, offline page.

Not done:
- Payments. Draft in PR #1 (branch claude/project-thread-abiwbw, written
  2026-12-21): /buy, /api/checkout, /api/stripe/webhook, table purchases. Do NOT
  merge it or run its SQL as is. It conflicts with `main` and predates minute
  billing: it sells "переводы" (20 / 100) and adds them to pack_balance, which is
  now pack_minutes; its texts are Russian only; its migration number 20261221000000
  is already taken by long_recordings. Until then the app says buying is coming soon.
- Prices are not confirmed by the owner. Draft: 40 min EUR 1.49, 200 min EUR 4.99,
  day pass EUR 1.99, week pass EUR 6.99.

SQL in Supabase is run by hand, so the repository can't show what has been run.
Ask the owner, then update this list:
- up to 20261225020000_slot_token.sql: the live site needs them;
- 20261225030000_minute_billing.sql: not confirmed. Without it 2 minutes are
  charged per step. Check: the account menu shows trial/pack as "X из Y" once it
  has been run, a single number before;
- 20261228000000_modes.sql: not confirmed. Without it "Конспект" returns
  summary_unavailable and "Субтитры" can hit the old limit of 12 parts per minute.

## Project
- Voice translator MVP: record Finnish speech, get the transcript and a translation
  (12 target languages, default Russian).
- The chat lives only in the browser tab (sessionStorage "aufin.chat"): it survives a
  page refresh and is erased on closing the tab or signing out. The database
  (Supabase) holds accounts, minutes and feedback, never recordings or translations.
- Stack: Next.js 16 (App Router) + React 19 + TypeScript + Tailwind 4, PWA, Supabase,
  deployed on Vercel. Checks: `npm run lint`, `npm run build` (no automated tests).

## Where things are
- src/app/translator.tsx: start page, chat, recording, modes, settings dialog.
- src/app/api/translate, api/summary, api/status: server routes.
- src/lib/translate-text.ts: prompts and calls to Claude / OpenAI;
  src/lib/translation-slot.ts: one request at a time.
- src/lib/status.ts: balances and out-of-minutes messages; src/lib/config.ts: limits.
- src/app/auth-forms.tsx, auth/confirm: accounts; src/app/admin: manager page.
- src/proxy.ts: refreshes the Supabase session cookies on every request.
- public/sw.js, public/offline.html: offline page (the only thing cached).

## Links
- Production app (permanent URL): https://aufin-psi.vercel.app/
- Vercel project: https://vercel.com/au-fin/aufin
- GitHub: https://github.com/Starik29/AuFin

## Deploy
- Every push to `main` deploys to production automatically.
- `vercel.json` pins the framework to Next.js: the Vercel project was created
  from an empty repo and otherwise served a 404.

## Communication
- The owner speaks Russian: reply in Russian, in plain language.

## Decisions (MVP)
- Direction: Finnish speech -> target language chosen in Settings (account menu in
  the chat header; default Russian; list in src/lib/languages.ts). Settings are
  per device (localStorage "aufin.settings"): translation on/off (off = Finnish
  text only, no Claude call, same price), show Finnish text, target language.
  /api/translate takes form fields `audio`, `recording_id`, `seconds`, `context`,
  `translate` ("0"/"1"), `target` (code), `engine` and `split`, and returns
  { finnish, translation, pairs, status }.
- User-visible texts never say "финский": use "оригинал / оригинальный" (in every
  interface language). Recognition itself is still Finnish only.
- Interface language: ru (default), en, uk, fi. Texts live in src/lib/i18n/*.ts
  (ru.ts defines the shape; add new texts to all four), read with useT(). Chosen
  on the start page or in Settings. /admin is Russian only. /api/translate errors
  return { code, error }; the app shows its own text for the code.
- Fonts: family and size set separately for original text, translation and
  interface (src/lib/ui-settings.ts, localStorage "aufin.ui"; font files via
  next/font in src/app/fonts.ts).
- Account menu (src/app/account-menu.tsx): round pastel avatar in the chat header
  with minutes left "X из Y", settings, feedback, sign-out and, for the manager,
  "Управление". Items are disabled while recording. Trial and pack totals =
  balance + minutes used from that source (translation_status; no total is stored).
- Chat header: first row = name, total minutes left (headerBalance: sum of all
  sources usable now), avatar; second row = "Копировать" and "Очистить".
- Accounts: open sign-up for anyone (Supabase Auth, email + password, email
  confirmation required, password from 8 characters). Pages: /signup, /login, /forgot-password,
  /reset-password; email links land on /auth/confirm (token_hash or PKCE code).
- Supabase project: West EU (Ireland). Schema lives in supabase/migrations;
  the owner runs new migrations by hand in the SQL Editor.
- /api/translate: requires a signed-in user. Each call is one part of a
  recording (recording_id). It first takes the user's slot with
  begin_translation (one request at a time, waits up to 25 s; 429 busy /
  rate_limited) and frees it with end_translation(token) in `finally`; the
  slot token stays on the server, so a user can't free the slot directly. Then it calls
  recording_precheck before work (402 when
  out of credits, 413 when over 30 min) and consume_recording_chunk after a
  successful part (silence is billed too). No service-role key is used.
- Database: Supabase Postgres, EU region, RLS on every table. No translation
  history stored (chat stays in the browser session only).
- Long recordings: up to 30 minutes. The browser cuts the recording into parts at
  pauses (relative to the speaker's average loudness) and sends them in order.
  Part length must not affect the price: charge by the recording's total seconds.
- Recording behaviour (translator.tsx):
  - hiding the app, locking the screen or losing the microphone (e.g. a call) stops
    the recording; what was recorded is still translated;
  - the screen is kept on while recording (Wake Lock, if the browser supports it);
  - without internet a banner is shown and recording can't be started;
  - on 429 the app waits (Retry-After) and retries the part up to 2 times;
  - each part is sent with the end of the previous original text (800 characters)
    as context;
  - tip about "Не беспокоить" can be hidden for good (localStorage "aufin.dndTipHidden").
- If a part is recognised but its translation fails, the original is shown with an
  error and that part is not charged. In "Конспект" minutes are charged for
  recognition, so a failed translation at the end does not return them.
- "Копировать" copies the whole chat with message times; the original is left out
  when it is hidden in Settings. There is no copy button on single messages.
- Look: light and dark theme follow the device; pastel (violet) accents.
- Modes (switch above the mic, default "sentences", saved in "aufin.settings".mode; MODE_SEGMENTS in
  src/lib/config.ts gives min / short-pause / max seconds per part):
  - subtitles (3-8 s parts): one message, each part's text on a new line;
  - phrases (2-15 s, cut at pauses): each part is its own message;
  - sentences (15-25 s): /api/translate with split=1 translates numbered sentences
    and returns `pairs`; each sentence is its own message;
  - summary (15-25 s parts, transcription only): after stop the app sends the whole
    text to /api/summary in chunks (SUMMARY_CHUNK_CHARS). Minutes were already
    charged for the recording; rpc claim_summary allows at most 30 chars per
    recorded second + 500 per recording (recordings.summary_chars), within 3 hours of
    the recording, so no extra text can be translated for free.
  Phrases/sentences insert messages before the pending "Слушаю…" placeholder.
  Migration 20261228000000_modes.sql: claim_summary, and begin_translation allows
  30 parts per minute (was 12) for subtitles.
- Chat scrolling: src/app/use-follow-scroll.ts glides down to new text, keeps the
  translation still while the original above it grows, and stops if the user scrolls up.
- Everything users and the manager see (balances, limits, charges, messages) is in
  MINUTES only; never "N переводов". The database stores minutes too (*_minutes
  columns; usage_events.minutes = minutes charged by that row, sum it, don't count rows).
- Billing: 1 minute for every started minute of one recording (table recordings;
  minutes_charged = ceil(total_seconds / 60)). With at least 1 minute left a part
  (max 2 min) is still processed and charged down to 0, so no recorded speech is lost.
- Migration 20261225030000_minute_billing.sql converted 2-minute units to minutes. Its
  functions still return the old unit fields for cached old pages, and
  src/lib/legacy-units.ts lets the site run on the old schema; both can be removed
  once the owner has run the SQL and the new site is live.
- Speech-to-text: OpenAI (check current transcribe model, older ones are being retired).
- Translation: chosen per device in Settings ("Переводчик", form field `engine`
  = "claude" | "openai"): Claude (default, claude-opus-5-5) or OpenAI (Responses
  API, model OPENAI_TRANSLATE_MODEL, default gpt-5.5 - not checked against
  OpenAI's docs, which the sandbox can't reach). With OpenAI chosen,
  ANTHROPIC_API_KEY is not needed. Speech-to-text is always OpenAI (the Claude
  API has no audio input).
- API keys live only in Vercel environment variables, never in code or chat.

## Environment variables (set in Vercel)
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` (required, secret).
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (required,
  public; Vercel refuses "Sensitive" for NEXT_PUBLIC_*). Inlined at build time.
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (optional, public): Cloudflare Turnstile
  site key. When set, sign-up, sign-in and forgot-password show the bot check
  and send `captchaToken`. The secret key goes only into Supabase
  (Authentication -> Attack Protection -> CAPTCHA, provider Turnstile). Set the
  Vercel variable and redeploy BEFORE enabling CAPTCHA in Supabase, or the
  forms stop working.
- `ACCESS_CODE` is no longer used (replaced by accounts); can be deleted.
- `OPENAI_TRANSCRIBE_MODEL` (optional, default `gpt-transcribe`).
- `OPENAI_TRANSLATE_MODEL` (optional, default `gpt-5.5`): OpenAI model for translation.
- `/api/status` reports only whether each is set (true/false).
- Gotcha: team-level "Shared" env vars in Vercel are NOT visible to the project
  until linked to it (or added in the project's own settings). Any env change
  needs a redeploy; pushing an empty commit to `main` triggers one.

## Monetisation (planned)
- 10 free trial minutes per account, once (not per day).
- Then one-time purchases via Stripe Checkout (cards, Apple/Google Pay, MobilePay;
  MobilePay has no recurring payments, so no subscriptions):
  - minute packs (planned 40 / 200 minutes, no expiry);
  - time passes (e.g. 1 day / 1 week): 200 minutes per calendar day
    (Europe/Helsinki) for ANY pass, no total cap for the period
    (profiles.pass_until + pass_daily_minutes). Packs have no daily limit.
- Spend order per minute: daily free (promo) -> free trial -> active pass -> pack balance.
- Out-of-credits messages (translation_status.reason):
  - trial_used_up -> "Закончились бесплатные минуты"
  - paid_used_up  -> "Закончились купленные минуты"
  - pass_daily_limit -> "Исчерпан дневной лимит пропуска..."
  - daily_free_limit, blocked (manager can block accounts)
- Owner: Finnish toiminimi, VAT-exempt (< EUR 20k). Vercel must move to Pro
  before taking payments (Hobby is non-commercial).
- Promo/test accounts (free, for testing and advertising): owner creates the
  user in Supabase (Authentication -> Users -> Add user, Auto Confirm), then runs
  `select public.grant_free_minutes('email', 200, 'note');` in the SQL Editor.
  Minutes go to profiles.trial_minutes (re-running resets, not adds). List: `select * from public.promo_accounts;` (owner only).
- Daily free minutes (renew every Helsinki calendar day): profiles.daily_free_minutes,
  usage_events.source = 'daily', spent first (admin -> daily -> trial -> pass -> pack).
  Grant: `select public.grant_daily_minutes('email', 200, 'note');` (0 = off).
  When used up: reason daily_free_limit. Given to the owner's two test accounts.
- Manager (one account, profiles.is_manager, unique): page /admin (link
  "Управление" in the account menu). Statistics, account editing (daily/one-off
  minutes, pack, pass days, unlimited, block, note), global settings in
  app_settings (trial for new accounts, pass daily cap, daily_reset_hour in
  Helsinki time used by helsinki_day_start()), transfer of manager rights.
  Transfer goes only to a registered account with a confirmed email: the page
  checks it first (admin_users), then asks "Вы уверены?"; admin_transfer_manager
  checks again in the database.
  All via SECURITY DEFINER rpc admin_* guarded by _require_manager(). The first
  manager is set by hand in SQL (email not stored in the repo).
- User feedback: item "Отзыв" in the account menu (src/app/feedback.tsx) -> rpc
  submit_feedback (max 2000 chars, 10 per 24 h per account) -> table feedback.
  Only the manager reads it, in /admin (admin_feedback, admin_feedback_set_read).
  No notification is sent for a new one.
- Build order: 1) accounts + DB (done), 2) trial limit + usage tracking (done),
  3) Stripe (draft, see Status).

## Abuse limits (migrations 20261225010000_abuse_limits.sql, 20261225020000_slot_token.sql)
- Free trial (app_settings.trial_minutes_new) is granted once per normalized
  mailbox (lowercase, no "+tag", Gmail dots ignored, googlemail = gmail), on
  email confirmation, and never to domains in public.blocked_email_domains
  (disposable mail). Only a SHA-256 of the normalized address is kept
  (public.trial_claims); it survives account deletion. handle_new_user creates
  the profile with trial_minutes = 0; grant_trial adds the trial on confirm.
  Promo grants (grant_free_minutes, admin_update_user) are not affected.
- One /api/translate request in flight per user (table translation_slots,
  no browser access; 90 s safety timeout) and max 30 requests per minute (table translation_attempts,
  kept 1 day). Admins skip both. Closes the race where parallel requests all
  passed recording_precheck before the first one was charged.
- Sign-up rate per IP is Supabase's built-in limit (Authentication -> Rate Limits).
