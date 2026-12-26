# Phase Tracker — Krikbuzz Live

| Phase | Name | Scope | Status | Verification Gate |
| --- | --- | --- | --- | --- |
| 1 | Environment Verification & Project Scaffolding | Inspect env, init Git + `.gitignore`, scaffold React/Vite/Tailwind + modular Express, env validation, `GET /api/health`, `/api` & `/ws` proxy, root scripts, docs, deployment plan, automated health test | **Complete (Accepted)** | `npm test`, `npm run build`, backend & frontend startup checks, `GET /api/health` returns exact `{"status":"ok"}` |
| 1.1 | Security Hardening & Initial GitHub Integration | Upgrade `zod` & `vitest`, deduplicate `vite`, achieve 0 vulnerabilities, configure Node `22.x` LTS (`engines` + `.nvmrc`), full regression & secret scan, initial commit & push to `main` | **Complete (`2fc85b4`)** | `npm audit` (0 vulns), `npm test`, `npm run build`, live checks, secret scan, push verified |
| 2 | Database, Auth & Roles (M1) | MongoDB Atlas + Mongoose connection, `User` model, idempotent admin/test-fan seed, `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`, Bearer JWT `authenticate` + `requireRole` middleware, auth rate limit, React auth UI, isolated MongoDB tests, Node 22 CI | **Complete (live Atlas smoke test pending local `.env`)** | Isolated MongoDB tests (12/12), build, audit (0 vulns), secret scan, push verified |
| 3 | Simulator, Live Feed & WebSocket Hub (M2, M3) | Continuous `demo` match simulator (≤3s/ball, infinite loop), `Ball` model with monotonic `seq`, `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, `POST /api/matches/:id/simulate` (admin-only), native `ws` hub `/ws?matchId=<id>&since=<seq>` with catch-up replay before live balls, mobile-first scoreboard & feed UI | Not Started | Catch-up replay order, scoring math, <1s fan-out, admin-only simulate tests pass |
| 4 | Predictions & Live Leaderboard (M4) | Pre-over prediction locking, one prediction per fan per over, scoring (10 exact / 3 adjacent), `POST /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`, prediction & leaderboard UI | Not Started | Lock timing, uniqueness, scoring & leaderboard tests pass |
| 5 | Fan Chat, Moderation & AI Features (M5, M6) | Realtime chat over WS, 5 msg / 10s rate limit, Gemini moderation returning HTTP 422, non-blocking per-ball AI commentary, grounded `POST /api/matches/:id/ask`, chat & Ask UI | Not Started | Rate-limit, 422 moderation, non-blocking commentary, grounded Ask tests pass |
| 6 | Product Quality, Accessibility & Hardening (M7) | Loading/empty/error states, keyboard navigation, ARIA basics, final responsive audit, security review, optional G2 innings summary | Not Started | Full test suite + build + accessibility audit |
| 7 | Production Deployment & Live Verification | Deploy single-service app, configure Atlas/Gemini env vars, verify live `/api/health`, WS catch-up, simulator continuity, submit report | Not Started | Live smoke tests pass |

**Optional / Bonus (if time permits after M1–M7):**
- G1: Redis pub/sub horizontal scaling across 2 instances
- G2: AI innings summary with 3 highlights
- Bonus: Push notifications for wickets, offline scorecard PWA, voice Ask the match
