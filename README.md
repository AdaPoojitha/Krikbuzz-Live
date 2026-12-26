# Krikbuzz Live

Real-time cricket match centre built for AccioJob Round 2.

> **Current Status:** **Phase 3 Complete** — Authentication & roles (M1), persistent MongoDB `Match` & `Ball` models, pure deterministic T20 cricket scoring engine, transactional server-side ball simulator (`demo`, every 3s, looping forever without resetting global `seq`), internal post-commit event bus, exact REST APIs (`GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, admin-only `POST /api/matches/:id/simulate`), responsive polling scoreboard UI, isolated replica-set tests (30/30 passing), and live Atlas verification.  
> WebSockets (Phase 4), predictions (Phase 5), and chat/AI (Phase 6) are **not implemented yet**.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 7, Tailwind CSS 4 |
| Backend | Node.js (22.x LTS prod), Express 5 (ESM), Zod 4 |
| Database | MongoDB Atlas + Mongoose 9 (replica-set transactions) |
| Auth | `bcryptjs` + `jsonwebtoken` (`HS256`, DB-backed RBAC) |
| Rate Limiting | `express-rate-limit` |
| Realtime *(Phase 4)* | Native WebSockets (`ws`) |
| AI *(Phase 6)* | Gemini API |
| Testing | Vitest 4 + Supertest + `mongodb-memory-server` (`MongoMemoryReplSet`) |
| CI | GitHub Actions on Node.js 22 LTS |

## Implemented API Endpoints (Phases 1–3)

| Method | Path | Auth | Response |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `200` `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | `201` `{ token, user }` (`role: "fan"`) |
| `POST` | `/api/auth/login` | Public | `200` `{ token, user }` |
| `GET` | `/api/auth/me` | Bearer | `200` `{ user }` |
| `GET` | `/api/matches` | Public | `200` `{ matches: [...] }` (includes `demo`) |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `200` `{ balls: [...] }` (ordered; missing `since` defaults to `0`; streamed, no truncation) |
| `POST` | `/api/matches/:id/simulate` | Bearer (**admin**) | `201` `{ ball, match }` (`401` missing token, `403` fan, `404` unknown match) |

## Local Setup & Scripts

Copy `.env.example` to `.env`, configure `MONGODB_URI` (targeting `/krikbuzz_live`) and `JWT_SECRET` (≥32 random chars), then:

```powershell
# Optional on Windows if local MongoDB is installed (avoids 881 MB postinstall download):
$env:MONGOMS_DISABLE_POSTINSTALL='1'
npm install

npm run verify:atlas   # Non-destructive Atlas ping & index check
npm run seed:admin     # Idempotently create admin from .env
npm run dev            # Backend (:5000, auto-simulating every 3s) + Vite (:5173)
npm test               # 30 tests across 4 files (unit + isolated MongoDB replica set)
npm run build          # Build client/dist
npm start              # Single-service production start
```

Optional simulator env vars: `SIMULATOR_ENABLED=true`, `SIMULATOR_INTERVAL_MS=3000`.

## Documentation Index
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md)
- [docs/PHASE_TRACKER.md](./docs/PHASE_TRACKER.md)
- [docs/DEPLOYMENT_PLAN.md](./docs/DEPLOYMENT_PLAN.md)
- [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md)
- [docs/PHASE_01_REPORT.md](./docs/PHASE_01_REPORT.md)
- [docs/PHASE_01_1_REPORT.md](./docs/PHASE_01_1_REPORT.md)
- [docs/PHASE_02_REPORT.md](./docs/PHASE_02_REPORT.md)
- [docs/PHASE_03_REPORT.md](./docs/PHASE_03_REPORT.md)
