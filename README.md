# Krikbuzz Live

Real-time cricket match centre built for AccioJob Round 2.

> **Current Status:** **Phase 2 Complete (Live Atlas smoke test pending local `.env`)** — MongoDB/Mongoose persistence layer, `User` model, Zod v4 validation, `bcryptjs` + JWT auth (`POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`), server-side `authenticate` & `requireRole` middleware, auth rate limiting, idempotent admin/test-fan seed scripts, responsive React auth UI, isolated MongoDB tests, and GitHub Actions Node 22 CI.  
> Ball simulator, WebSockets, predictions, chat, and AI features are **not implemented yet** (Phases 3–5).

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 7, Tailwind CSS 4 |
| Backend | Node.js (22.x LTS prod), Express 5 (ESM), Zod 4 |
| Database | MongoDB Atlas + Mongoose 9 |
| Auth | `bcryptjs` + `jsonwebtoken` (`HS256`, DB-backed RBAC) |
| Rate Limiting | `express-rate-limit` |
| Realtime *(Phase 3+)* | Native WebSockets (`ws`) |
| AI *(Phase 5+)* | Gemini API |
| Testing | Vitest 4 + Supertest + `mongodb-memory-server` (isolated) |
| CI | GitHub Actions on Node.js 22 LTS |

## Local Setup

### 1. Prerequisites
- Node.js `>= 22.12.0` (`.nvmrc` pins `22` LTS for production)
- npm `>= 10`
- MongoDB Atlas cluster URI (or local MongoDB for development)

### 2. Environment Configuration
Copy `.env.example` to `.env` (never commit `.env`):

```powershell
Copy-Item .env.example .env
```

Generate a strong `JWT_SECRET` locally:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Fill in at minimum:
- `MONGODB_URI` — your MongoDB Atlas connection string
- `JWT_SECRET` — at least 32 random characters

Optional (for explicit seed scripts):
- `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, `ADMIN_SEED_NAME`
- `TEST_FAN_EMAIL`, `TEST_FAN_PASSWORD`, `TEST_FAN_NAME`

### 3. Install Dependencies
If you already have MongoDB installed locally (to skip downloading the large `mongodb-memory-server` postinstall archive on Windows):

```powershell
$env:MONGOMS_DISABLE_POSTINSTALL='1'
npm install
```

Otherwise, `npm install` works directly.

### 4. Verify Atlas Connectivity & Seed Accounts
```powershell
npm run verify:atlas   # Read-only ping + users.email unique index check
npm run seed:admin     # Idempotently creates admin from .env (never promotes fans or resets passwords)
npm run seed:fan       # Optional disposable evaluation fan account from .env
```

### 5. Root Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Runs Express server (`:5000`) and Vite dev server (`:5173`) concurrently |
| `npm run dev:server` | Runs Express backend only with `node --watch` |
| `npm run dev:client` | Runs Vite frontend only with `/api` and `/ws` proxy |
| `npm run build` | Builds frontend production bundle into `client/dist` |
| `npm start` | Starts Express server (requires `MONGODB_URI` & `JWT_SECRET`; serves `client/dist`) |
| `npm test` | Runs Vitest + Supertest suite against isolated ephemeral MongoDB |
| `npm run test:watch` | Runs Vitest in watch mode |
| `npm run verify:atlas` | Runs non-destructive MongoDB Atlas connectivity & index check |
| `npm run seed:admin` | Explicit idempotent admin account creation |
| `npm run seed:fan` | Explicit optional disposable fan test account creation |

## Creating Test Accounts Securely
- **Never** hardcode passwords or commit `.env`.
- Use `POST /api/auth/signup` for normal fan accounts (always assigned `role: "fan"`).
- Use `npm run seed:admin` with private `.env` values to create an admin account explicitly.
- Use `npm run seed:fan` with a **separate disposable email/password** (never your personal or admin credentials) for evaluation testing.

## Documentation Index
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md)
- [docs/PHASE_TRACKER.md](./docs/PHASE_TRACKER.md)
- [docs/DEPLOYMENT_PLAN.md](./docs/DEPLOYMENT_PLAN.md)
- [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md)
- [docs/PHASE_01_REPORT.md](./docs/PHASE_01_REPORT.md)
- [docs/PHASE_01_1_REPORT.md](./docs/PHASE_01_1_REPORT.md)
- [docs/PHASE_02_REPORT.md](./docs/PHASE_02_REPORT.md)
