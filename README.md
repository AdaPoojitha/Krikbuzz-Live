# Krikbuzz Live

Real-time cricket match centre built for AccioJob Round 2.

> **Current Status:** **Phase 9 Final QA Complete — Production-Ready (M1–M7 Verified!)**  
> All **11/11 exact AccioJob contracts**, **55/55 automated tests**, **GitHub Actions Node 22 LTS CI** (green across 5 consecutive commits), **isolated headless Chrome QA (`320–1440px`, 0 overflow, 0 errors)**, **3-min sustained Gemini commentary test (`62/64`)**, **50-client real-AI WS load test (`1000/1000`, max `6ms`)**, **0 npm vulnerabilities**, and **0 Git history secret hits** pass.  
> See [docs/FINAL_QA_REPORT.md](./docs/FINAL_QA_REPORT.md), [docs/REQUIREMENT_TRACEABILITY.md](./docs/REQUIREMENT_TRACEABILITY.md), and [docs/PRODUCTION_READINESS.md](./docs/PRODUCTION_READINESS.md).

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 7, Tailwind CSS 4 |
| Backend | Node.js (22.x LTS prod), Express 5 (ESM), Zod 4 |
| Database | MongoDB Atlas + Mongoose 9 (replica-set transactions) |
| Realtime | Native WebSockets (`ws` 8.23.4) attached to same HTTP server at `/ws` |
| Auth | `bcryptjs` + `jsonwebtoken` (`HS256`, DB-backed RBAC) |
| Rate Limiting | `express-rate-limit` |
| AI *(Phase 6)* | Gemini API |
| Testing | Vitest 4 + Supertest + `mongodb-memory-server` (`MongoMemoryReplSet`) |
| Load Testing | `scripts/ws-load-test.mjs` (`npm run test:ws-load`) |
| CI | GitHub Actions on Node.js 22 LTS |

## Implemented Contracts (Phases 1–7 — All M1–M6 Complete)

| Method / Proto | Path | Auth | Response |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `200` `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | `201` `{ token, user }` (`role: "fan"`) |
| `POST` | `/api/auth/login` | Public | `200` `{ token, user }` |
| `GET` | `/api/auth/me` | Bearer | `200` `{ user }` |
| `GET` | `/api/matches` | Public | `200` `{ matches: [...] }` (includes `demo`) |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `200` `{ balls: [...] }` (ordered, includes persisted commentary; missing `since` defaults to `0`) |
| `POST` | `/api/matches/:id/simulate` | Bearer (**admin**) | `201` `{ ball, match }` (`401`/`403`/`404`) |
| `POST` | `/api/matches/:id/predictions` | Bearer | `201` `{ prediction, window }` (`bucket`: `"0-5"`, `"6-10"`, `"11+"`; `409` duplicate or `OVER_LOCKED`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | `200` `{ matchId, leaderboard: [...] }` (cumulative per match, no emails/hashes) |
| `POST` | `/api/matches/:id/chat` | Bearer | `201` `{ message }` (`422` blocked, `429` >5/10s with `Retry-After`, `503` fail-closed AI outage) |
| `GET` | `/api/matches/:id/chat` | Public | `200` `{ matchId, messages: [...], nextCursor }` (default 50, max 100, approved only) |
| `POST` | `/api/matches/:id/ask` | Public (opt. Bearer) | `200` `{ "answer": "..." }` (rate-limited, allowlist intent + verified stats, refuses unsupported/secret probes) |
| `GET` | `/api/matches/:id/predictions/window` | Public | `200` `{ matchId, window }` |
| `GET` | `/api/matches/:id/predictions/me` | Bearer | `200` `{ window, predictions }` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | `type: "ball"` (monotonic `seq`), plus non-ball `leaderboard`, `prediction_window`, `chat`, `commentary` |

## Scripts

```powershell
# Optional on Windows if local MongoDB is installed (avoids 881 MB postinstall download):
$env:MONGOMS_DISABLE_POSTINSTALL='1'
npm install

npm run verify:atlas   # Non-destructive Atlas ping & index check
npm run seed:admin     # Idempotently create admin from .env
npm run dev            # Backend (:5000, auto-simulating every 2800ms, /ws) + Vite (:5173)
npm test               # 37 tests across 5 files (unit + isolated replica-set + real WS)
npm run test:ws-load   # 50-client WS load + 10-client reconnect catch-up test against running server
npm run build          # Build client/dist
npm start              # Single-service production start
```

Configurable load test flags:
```powershell
node scripts/ws-load-test.mjs --url http://127.0.0.1:5000 --match demo --clients 50 --deliveries 20 --reconnect-count 10 --timeout 120000
```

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
- [docs/PHASE_04_REPORT.md](./docs/PHASE_04_REPORT.md)
