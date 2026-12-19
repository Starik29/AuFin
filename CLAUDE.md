# AuFin — notes for Claude

@AGENTS.md

## Project
- Voice translator MVP: record speech (e.g. Finnish), get transcript + Russian translation.
- Chat lives only in the current session; no history, no database yet.
- Stack: Next.js (App Router) + TypeScript + Tailwind, PWA, deployed on Vercel.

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
- Direction: Finnish -> Russian only.
- Accounts: open sign-up for anyone (Supabase Auth, email + password, email
  confirmation required). Pages: /signup, /login, /forgot-password,
  /reset-password; email links land on /auth/confirm (token_hash or PKCE code).
- Supabase project: West EU (Ireland). Schema lives in supabase/migrations;
  the owner runs new migrations by hand in the SQL Editor.
- /api/translate: requires a signed-in user, checks translation_status before
  work (402 when out of credits) and calls consume_translation only after a
  successful translation. No service-role key is used.
- Database: Supabase Postgres, EU region, RLS on every table. No translation
  history stored (chat stays in the browser session only).
- Recording limit: 2 minutes (may grow later: chunking or direct upload to storage).
- Speech-to-text: OpenAI (check current transcribe model, older ones are being retired).
- Translation: Anthropic Claude.
- API keys live only in Vercel environment variables, never in code or chat.

## Environment variables (set in Vercel)
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` (required, secret).
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (required,
  public; Vercel refuses "Sensitive" for NEXT_PUBLIC_*). Inlined at build time.
- `ACCESS_CODE` is no longer used (replaced by accounts); can be deleted.
- `OPENAI_TRANSCRIBE_MODEL` (optional, default `gpt-transcribe`).
- `/api/status` reports only whether each is set (true/false).
- Gotcha: team-level "Shared" env vars in Vercel are NOT visible to the project
  until linked to it (or added in the project's own settings). Any env change
  needs a redeploy; pushing an empty commit to `main` triggers one.

## Monetisation (planned)
- 5 free trial translations per account, once (not per day).
- Then one-time purchases via Stripe Checkout (cards, Apple/Google Pay, MobilePay;
  MobilePay has no recurring payments, so no subscriptions):
  - translation packs (e.g. 20 / 100 translations, no expiry);
  - time passes (e.g. 1 day / 1 week): 100 translations per calendar day
    (Europe/Helsinki) for ANY pass, no total cap for the period
    (profiles.pass_until + pass_daily_cap). Packs have no daily limit.
- Spend order per translation: free trial -> active pass -> pack balance.
- Out-of-credits messages (translation_status.reason):
  - trial_used_up -> "Закончились бесплатные переводы" (owner's wording)
  - paid_used_up  -> "Закончились купленные переводы"
  - pass_daily_limit -> "Исчерпан дневной лимит пропуска (100 переводов)"
- Owner: Finnish toiminimi, VAT-exempt (< EUR 20k). Vercel must move to Pro
  before taking payments (Hobby is non-commercial).
- Build order: 1) accounts + DB, 2) trial limit + usage tracking, 3) Stripe.
