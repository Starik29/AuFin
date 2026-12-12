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
