# Krikbuzz Live

Real-time cricket match centre built for AccioJob Round 2.

> **Current Status:** **Phase 1 Complete (Pending Verification/Review)** — Environment verification, monorepo scaffold, environment variable validation, `GET /api/health` endpoint, Vite dev proxy (`/api` and `/ws`), single-service production static-serving setup, automated health test, and project documentation.  
> Match data, authentication, database persistence, WebSocket hub, simulator, predictions, chat, and AI features are **not implemented yet** (scheduled for Phases 2–6).

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 6, Tailwind CSS 4 |
| Backend | Node.js, Express 5 (ESM) |
| Database *(Phase 2+)* | MongoDB Atlas + Mongoose |
| Realtime *(Phase 3+)* | Native WebSockets (`ws`) |
| Auth *(Phase 2+)* | JWT + bcrypt (planned `bcryptjs` for pure-JS compatibility) |
| AI *(Phase 5+)* | Gemini API |
| Testing | Vitest + Supertest |
| Deployment | Single-service Node.js host (Express serves built `client/dist`) |

## Repository Layout

```text
Krikbuzz-Live/
├── .env.example          # Environment variable template (no real secrets)
├── .gitignore            # Excludes .env, credentials, node_modules, dist, logs
├── package.json          # Root npm workspaces and scripts
├── vitest.config.js      # Automated test configuration
├── README.md
├── ARCHITECTURE.md
├── client/               # React + Vite + Tailwind CSS frontend
├── server/               # Modular Express backend
│   └── src/
│       ├── config/       # Env validation (Zod)
│       ├── controllers/  # HTTP request handlers
│       ├── routes/       # Express route definitions
│       ├── services/     # Business logic (Phase 2+)
│       ├── models/       # Mongoose models (Phase 2+)
│       ├── middleware/   # 404 & error handlers (+ auth/rate-limit in Phase 2+)
│       ├── websocket/    # Native `ws` hub (Phase 3+)
│       ├── simulator/    # Continuous demo match ball simulator (Phase 3+)
│       └── utils/        # Shared helpers (Phase 2+)
├── tests/                # Vitest + Supertest suites
└── docs/                 # Requirements, phase tracker, AI log, deployment plan, reports
```

## Quick Start (Phase 1)

### 1. Prerequisites
- Node.js `>= 20` (LTS recommended for production; verified locally on the version recorded in `docs/PHASE_01_REPORT.md`)
- npm `>= 10`
- Git

### 2. Environment Setup
Copy `.env.example` to `.env` if you want to customize local settings:

```powershell
Copy-Item .env.example .env
```

All external keys (`MONGODB_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, admin seed variables) are optional during Phase 1 and will become required as their phases are implemented. Never commit `.env`.

### 3. Install Dependencies
```powershell
npm install
```

### 4. Root Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Runs Express server (`:5000`) and Vite dev server (`:5173`) concurrently |
| `npm run dev:server` | Runs Express backend only with `node --watch` |
| `npm run dev:client` | Runs Vite frontend only with `/api` and `/ws` proxy |
| `npm run build` | Builds frontend production bundle into `client/dist` |
| `npm start` | Starts Express server (serves `client/dist` when built) |
| `npm test` | Runs Vitest + Supertest suite once |
| `npm run test:watch` | Runs Vitest in watch mode |

### 5. Verify Health Endpoint
With the server running:

```text
GET http://localhost:5000/api/health
Response: 200 OK -> {"status":"ok"}
```

## Documentation Index

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, dev vs production routing, WebSocket & data flow
- [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md) — Verbatim AccioJob mandatory/optional requirements & API contracts
- [docs/PHASE_TRACKER.md](./docs/PHASE_TRACKER.md) — Phase-by-phase plan and progress status
- [docs/DEPLOYMENT_PLAN.md](./docs/DEPLOYMENT_PLAN.md) — Always-on hosting, storage growth, and Gemini quota plan through 31 Jan
- [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) — Honest record of AI-assisted work
- [docs/PHASE_01_REPORT.md](./docs/PHASE_01_REPORT.md) — Actual verification commands, outputs, versions, and issues
