# 🎯 Metas do Ano — Yearly Goals Tracker

A yearly goals tracker built by [Diego Hebling](https://github.com/diegohebling).
Set goals for the year (starting 2027), log weekly or monthly check-ins with
how much was realized and how much was spent, and watch overall progress
against how much of the year has already elapsed.

Um acompanhador de metas anuais: defina metas para o ano (começando em 2027),
registre check-ins semanais ou mensais com o realizado e o gasto, e acompanhe
o progresso geral comparado ao ano já decorrido.

## Features / Funcionalidades

- Goals with a target in **percent or real value**, estimated cost and currency
- Weekly or monthly **check-ins**: realized amount + amount spent per period
- Overall progress vs. elapsed year, with an on-pace / behind-pace indicator
- Per-goal remaining amount, budget spent and pace
- Monthly chart: realized × spent
- Search, category filter and sorting (progress, title, spent)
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
| GET | `/api/goals` | List goals with their check-ins (auth) |
| POST | `/api/goals` | Create a goal (auth) |
| PUT | `/api/goals/:id` | Update a goal (auth) |
| DELETE | `/api/goals/:id` | Delete a goal and its check-ins (auth) |
| POST | `/api/goals/:id/checkins` | Add a check-in (auth) |
| DELETE | `/api/checkins/:id` | Delete a check-in (auth) |

## Author

Diego Hebling — Kraków, Poland · [diegohebling.top](https://diegohebling.top) ·
[GitHub](https://github.com/diegohebling)
