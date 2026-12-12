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
- Single user (the owner); no registration. Protect with a simple access code.
- Recording limit: 2 minutes (may grow later: chunking or direct upload to storage).
- Speech-to-text: OpenAI (check current transcribe model, older ones are being retired).
- Translation: Anthropic Claude.
- API keys live only in Vercel environment variables, never in code or chat.

## Environment variables (set in Vercel)
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `ACCESS_CODE` (required).
- `OPENAI_TRANSCRIBE_MODEL` (optional, default `gpt-transcribe`).
- `/api/status` reports only whether each is set (true/false).
- Gotcha: team-level "Shared" env vars in Vercel are NOT visible to the project
  until linked to it (or added in the project's own settings). Any env change
  needs a redeploy; pushing an empty commit to `main` triggers one.
