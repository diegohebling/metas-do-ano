# 🎯 Metas do Ano — Yearly Goals Tracker

A yearly goals tracker built by [Diego Hebling](https://github.com/diegohebling).
Set goals for the year (starting 2027), log weekly or monthly check-ins with
how much was realized and how much was saved up toward the goal, and watch overall progress
against how much of the year has already elapsed.

Um acompanhador de metas anuais: defina metas para o ano (começando em 2027),
registre check-ins semanais ou mensais com o realizado e o valor guardado, e acompanhe
o progresso geral comparado ao ano já decorrido.

**Live:** https://metas-do-ano.hebling.workers.dev (Cloudflare Workers free tier, KV persistence, Google sign-in allowlist)

## Features / Funcionalidades

- Goals with a target in **percent or real value**, amount to save up and currency
- Weekly or monthly **check-ins**: realized amount + amount saved in the period
- Overall progress vs. elapsed year, with an on-pace / behind-pace indicator
- Per-goal remaining amount, amount saved vs. amount still to save, and pace
- Monthly chart: realized × saved
- Search, category filter and sorting (progress, title, saved)
- **Currencies BRL / PLN / EUR / USD**: per-goal currency and a display-currency
  switcher with automatic conversion at the **daily NBP rate** (Polish central
  bank table A, Frankfurter/ECB backup), showing the quote, source and date;
  conversion is display-only, stored amounts keep their original currency
- **Interface in Portuguese, English, Polish and Russian**, preference saved
- **Edit an existing goal** (title, category, year, target, amount to save,
  currency, cadence) without losing its check-ins
- **Secure Google sign-in** with an e-mail allowlist — the board stays locked
  for anyone else; sessions last 7 days
- Visible technology section in the UI

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19 + TypeScript + Vite |
| API | Node.js + Express, REST endpoints |
| API design | Python/FastAPI-style architecture: resource routers, boundary validation, typed shapes |
| Data model | SQL-shaped relational model (`goals`, `checkins` with primary/foreign keys), persisted to a JSON file for zero-setup runs — swap `load()/save()` for SQLite/Postgres |
| Auth | Google Identity Services; ID token verified server-side, allowlist, HMAC-signed session |

## Run locally / Rodar localmente

```bash
npm install
cp .env.example .env   # adjust if needed; no secrets are committed
npm run dev:api        # API on http://localhost:3001
npm run dev            # frontend on http://localhost:5173 (proxies /api)
```

Production:

```bash
npm run build
SESSION_SECRET=<long-random-string> npm start   # serves API + built frontend
```

## Configuration

| Variable | Meaning |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Public Google OAuth Web Client ID (not a secret). The origin you serve from must be listed under "Authorized JavaScript origins" in Google Cloud. |
| `ALLOWED_EMAILS` | Comma-separated Google accounts allowed to sign in. Default: the owner's two accounts. |
| `SESSION_SECRET` | Long random string used to sign session tokens. Never commit it. |
| `PORT` | API port (default `3001`). |

## API

| Method | Route | Description |
| --- | --- | --- |
| GET | `/api/auth/config` | Public Google Client ID for the login button |
| POST | `/api/auth/google` | Verify Google ID token, return session token |
| GET | `/api/rates` | Daily BRL/PLN/EUR/USD rates, NBP table A (auth, cached 15 min) |
| GET | `/api/goals` | List goals with their check-ins (auth) |
| POST | `/api/goals` | Create a goal (auth) |
| PUT | `/api/goals/:id` | Update a goal (auth) |
| DELETE | `/api/goals/:id` | Delete a goal and its check-ins (auth) |
| POST | `/api/goals/:id/checkins` | Add a check-in (auth) |
| DELETE | `/api/checkins/:id` | Delete a check-in (auth) |

## Author

Diego Hebling — Kraków, Poland · [diegohebling.top](https://diegohebling.top) ·
[GitHub](https://github.com/diegohebling)


## Deploy (Cloudflare Workers, free)

Production runs as a single Cloudflare Worker serving the built frontend
and the REST API on one origin, with durable persistence in Cloudflare KV
(binding `METAS_KV`, key `db`). `SESSION_SECRET` is a Worker secret.

```bash
npm run build
node scripts/build-worker.mjs   # embeds dist assets into dist-worker/worker.js
python3 scripts/deploy.py       # uploads via the Cloudflare connector
```

The public origin must be listed in the Google OAuth client's
Authorized JavaScript origins for the sign-in button to work.
