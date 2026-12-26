# Architecture — Krikbuzz Live

## Overview

Krikbuzz Live uses a **single-service monorepo architecture**:
- **`client/`** — Mobile-first React + Vite + Tailwind CSS SPA.
- **`server/`** — Modular Node.js + Express HTTP API and (in Phase 3) native `ws` WebSocket hub + continuous ball simulator.
- **`tests/`** — Automated Vitest + Supertest integration tests.
- **`docs/`** — Requirements, tracking, deployment strategy, AI usage log, and phase verification reports.

## Why Same-Origin Single-Service Deployment?

In production, Express serves both:
1. The REST API under `/api/*`
2. The WebSocket upgrade endpoint at `/ws`
3. The compiled React static assets from `client/dist` (with SPA fallback for non-API/non-WS GET routes)

Benefits:
- **No CORS friction** in production (frontend, REST API, and WebSocket share the exact same origin).
- **Relative client URLs** (`/api/health`, `ws(s)://<host>/ws`) work identically in local development, staging, and production.
- **Single port (`PORT`)** matches PaaS hosting conventions (Render, Railway, Fly.io, DigitalOcean App Platform).

## Development Proxy Flow

During local development, Vite runs on `http://localhost:5173` and Express runs on `http://localhost:5000`:

```mermaid
flowchart LR
    Browser["Browser (localhost:5173)"]
    Vite["Vite Dev Server (:5173)"]
    Express["Express + HTTP Server (:5000)"]
    API["/api/* REST Routes"]
    WS["/ws WebSocket Hub (Phase 3)"]

    Browser -->|"GET /"| Vite
    Browser -->|"/api/*"| Vite
    Browser -->|"/ws"| Vite
    Vite -->|"proxy http://localhost:5000"| API
    Vite -->|"proxy ws://localhost:5000 (ws: true)"| WS
    API --- Express
    WS --- Express
```

## Production Flow (Azure Student VM — Live Deployment)

Deployed at **https://krikbuzz-live.austriaeast.cloudapp.azure.com** (`Standard_B2als_v2`, Ubuntu `24.04.5 LTS`, Austria East, **INR 0 out-of-pocket**):

```mermaid
flowchart LR
    Fan["Fan Browser (Mobile / Desktop)"]
    Caddy["Caddy Reverse Proxy (:80/:443, Let's Encrypt TLS)"]
    Server["krikbuzz-live.service (Node 22, 127.0.0.1:5000)"]
    Static["client/dist Static Bundle"]
    API["/api/* REST Controllers"]
    Hub["/ws Hub (native ws)"]
    Sim["Ball Simulator (id: demo, 2800ms)"]
    DB["MongoDB 8.0.40 Replica Set rs0 (127.0.0.1:27017, auth+keyFile)"]
    LLM["Gemini API (gemini-3.5-flash-lite, 500 RPD Free Tier)"]

    Fan -->|"HTTPS / WSS (same origin)"| Caddy
    Caddy -->|"reverse_proxy + WS upgrade"| Server
    Server --> Static
    Server --> API
    Server --> Hub
    Server --- Sim
    API --- DB
    Sim --- DB
    API -->|"moderation / ask"| LLM
    Sim -.->|"batched async commentary"| LLM
```

## Modular Backend Architecture (`server/src/`)

| Directory | Responsibility |
| --- | --- |
| `config/` | Environment validation (`env.js`) and pooled Mongoose connection manager (`db.js`). |
| `controllers/` | Thin HTTP handlers (`health.controller.js`, `auth.controller.js`, `match.controller.js`). |
| `routes/` | Express routers mounted under `/api` (`health.routes.js`, `auth.routes.js`, `match.routes.js`). |
| `services/` | Core business logic (`auth.service.js`, transactional `simulation.service.js` with `withMatchLock`). |
| `models/` | Mongoose schemas (`User.js`, `Match.js`, `Ball.js` with unique `{ matchId, seq }` index). |
| `middleware/` | `notFound.js`, `errorHandler.js`, `auth.js` (`authenticate` + `requireRole`), `rateLimit.js`. |
| `events/` | Internal post-commit ordered event bus (`matchEvents.js`) prepared for Phase 4 WebSocket fan-out. |
| `scripts/` | Explicit CLI utilities (`seedAdmin.js`, `seedTestFan.js`, `verifyAtlas.js`). |
| `websocket/` | Native `ws` server attached to Node's `http.Server` on `/ws` (Phase 4). |
| `simulator/` | Automatic non-overlapping ball simulator (`matchSimulator.js`, default `3000ms`) for match `demo`. |
| `utils/` | Shared helpers (`errors.js`, `password.js`, `jwt.js`, `authSchemas.js`, `rng.js`, pure `scoringEngine.js`). |

## Persistent Simulation Pipeline (Phase 3 / M2)

```mermaid
flowchart LR
    Tick["MatchSimulator (3000ms chained setTimeout)"]
    Admin["POST /api/matches/:id/simulate (admin only)"]
    Lock["withMatchLock(matchId) Mutex"]
    Tx["MongoDB Transaction (Ball.create + Match.save)"]
    Engine["Pure scoringEngine.applyDelivery()"]
    Bus["matchEventBus (post-commit only)"]
    WS["Phase 4 WebSocket Hub (planned)"]

    Tick --> Lock
    Admin --> Lock
    Lock --> Tx
    Tx --> Engine
    Engine --> Tx
    Tx -->|"ONLY after commit"| Bus
    Bus -.-> WS
```

- **Crash safety:** Ball insert and Match state/`lastSeq` update run inside one MongoDB transaction. If the transaction aborts, zero events are emitted and state rolls back cleanly.
- **Historical integrity:** Global `lastSeq` on `demo` never resets when match cycles loop (`demo-c1` → `demo-c2` → ...), and historical `Ball` documents are never deleted.
## Native WebSocket Hub & Race-Free Replay (Phase 4 / M3)

Attached directly to the existing Node `http.Server` on the same origin and port at `/ws?matchId=<id>&since=<seq>` (no Socket.IO, no second port).

```mermaid
flowchart LR
    Commit["Committed Tx -> matchEventBus"]
    Hub["wsHub Rooms (Map<matchId, Set<Client>>)"]
    Replay["mode = 'replaying': cursor (since < seq <= highWater) + buffer"]
    Drain["Atomic sync drain (dedup seq <= lastSentSeq) -> mode = 'live'"]
    Live["Single JSON.stringify per room -> all live clients"]

    Commit --> Hub
    Hub --> Replay
    Replay --> Drain
    Drain --> Live
```

- **Why zero races/duplicates/gaps?** Clients register in `mode = 'replaying'` **before** querying `Match.lastSeq`. Any ball committed during the cursor read is buffered; once replay ends, the buffer drains synchronously (no `await`s!) deduping by `seq <= lastSentSeq`, then flips to `live`.
- **Slow-client protection:** Ping/pong heartbeat clears dead sockets; `bufferedAmount` and replay-buffer caps disconnect overloaded clients with code `1013` so healthy fans are never blocked.
- **Future scaling (G1):** Redis pub/sub can later sit behind `matchEventBus` to fan out across multiple always-on instances without changing the frontend or WS contract.
- **Hosting requirement:** Single always-on Node.js instance supporting HTTPS/WSS upgrades and continuous simulator execution (not serverless functions).

## Prediction Locking & Idempotent Settlement (Phase 5 / M4)

- **Shared mutex:** `POST /api/matches/:id/predictions` and `simulateNextDelivery()` both acquire `withMatchLock(matchId)`. A prediction for over `K` can never race past the first delivery (including a wide or no-ball) of over `K`.
- **Cycle isolation:** Unique index `{ userId, matchId, cycleId, innings, over }` separates predictions across looping `demo` match cycles while the leaderboard aggregates cumulatively across settled predictions for the public `matchId`.
- **Non-blocking & crash-recoverable:** `over_completed` triggers async `setImmediate` settlement computed strictly from persisted `Ball` records (including extras). Conditional `{ _id, status: 'pending' }` updates prevent double-scoring, and `recoverPendingPredictions()` runs automatically on server startup.
- **Non-ball WS updates:** `leaderboard` and state-change `prediction_window` events fan out to live clients without consuming ball `seq` numbers or interfering with ball replay.

## Realtime Fan Chat & AI Moderation (Phase 6 / M5)

- **Rolling rate limit (`chatRateLimit.js`):** Synchronous per-user `5` moderation attempts per rolling `10,000ms` window (counts both allowed and `422`-blocked attempts to protect Gemini quota; sets `Retry-After` on `429`; periodically prunes expired entries).
- **Two-stage fail-closed moderation:**
  1. Lightweight local safeguard (`source: 'prefilter'`) catching severe unambiguous English, Romanized Hindi, and Romanized Telugu abuse — never represented as AI.
  2. Official `@google/genai` SDK (`gemini-3.5-flash-lite`) classifying untrusted text wrapped in escaped `<untrusted_fan_message>` delimiters into strict Zod-validated `{ allowed, reason }`. Fails closed with `HTTP 503` on timeout, invalid output, or outage.
- **Persistence & broadcast order:** Blocked messages are **never persisted or broadcast**. Approved messages persist to `chatmessages` and fan out on `/ws` as `{ type: "chat", matchId, message }` without consuming ball `seq` numbers.

## Grounded AI Commentary & Ask the Match (Phase 7 / M6)

- **Shared priority coordinator (`aiCoordinator.js`):** Interactive `chat` moderation and `ask` queries run at **high priority**; batched background commentary runs at **low priority** so commentary never starves users.
- **Batched commentary worker (`commentary.worker.js`):** Picks up pending/retryable balls (partial MongoDB index excludes completed balls), sends batches of up to `5` to `gemini-3.5-flash-lite`, validates every line with `commentaryValidator.js` (zero invented shots/weather/numbers/contradictions), persists atomically, and emits `{ type: "commentary", matchId, seq, commentary }` without delaying ball delivery or consuming `seq`.
- **Grounded `Ask the Match` (`ask.service.js` + `matchStats.service.js`):** Gemini classifies untrusted questions into a strict allowlist intent (no arbitrary queries/code/arithmetic). Backend computes exact deterministic statistics (`asOfSeq` snapshot) and renders the verified answer directly. Fails over cleanly to deterministic keyword intent matching if Gemini is unavailable (never labeled as AI).

## Responsive & Accessible Frontend (Phase 8 / M7)

- **Single shared connection:** `App.jsx` calls `useMatchSocket('demo')` once and passes live state to `LiveScoreboard`, `PredictionPanel`, `LeaderboardPanel`, and `FanChat` (plus offline/online detection and manual retry while keeping last valid score visible).
- **Zero extra UI libraries:** Inline SVG icons (`Icons.jsx`), Tailwind v4 dark sports theme (deep slate, emerald live, amber predictions/ranks, purple AI), `prefers-reduced-motion`, skip-to-content link, `Escape`-dismissible Auth modal, and restrained `aria-live="polite"` regions.
- **Layouts:** Desktop `lg:` 2-column match centre (scoreboard + commentary left, sticky tabbed tools right). Mobile `<lg` scoreboard-first layout with sticky 5-tab bottom navigation (`Live`, `Predict`, `Ranks`, `Chat`, `Ask AI`).

## Authentication & Authorization Architecture (Phase 2 / M1)

```mermaid
sequenceDiagram
    participant Client as React Client
    participant API as Express Auth API
    participant DB as MongoDB (User Model)

    Client->>API: POST /api/auth/signup {name, email, password}
    API->>API: Zod validate & strip unknown fields (e.g. role)
    API->>API: bcryptjs hash (<=72 UTF-8 byte guard)
    API->>DB: Insert User (role: "fan", unique normalized email)
    DB-->>API: Saved user (or 11000 duplicate -> HTTP 409)
    API-->>Client: 201 {token (HS256, sub=user.id), user}

    Client->>API: Protected Route (Authorization: Bearer token)
    API->>API: Verify HS256 signature, issuer & expiry
    API->>DB: User.findById(payload.sub) (passwordHash excluded)
    DB-->>API: Trusted user + current role
    API->>API: requireRole(...) -> 403 if insufficient
```

- **Token storage trade-off:** Because the AccioJob contract returns `{ token, user }` and expects `Authorization: Bearer <token>`, the React client persists only the JWT string in `localStorage` and validates/restores the trusted user profile via `GET /api/auth/me` on mount (clearing invalid/expired tokens automatically). Plaintext passwords are never stored.
- **No public admin signup:** Admin accounts can only be created via `npm run seed:admin`, which is idempotent, never resets existing passwords, and refuses to silently promote existing fan accounts.

## Separation of `app.js` and `index.js`

- `server/src/app.js` exports `createApp({ env })` **without calling `server.listen()`**. This lets Supertest invoke Express routes directly in memory with zero port conflicts.
- `server/src/index.js` loads validated env vars, creates `http.createServer(app)`, reserves the Phase 3 WebSocket upgrade attachment point, binds `PORT`, and handles `SIGINT`/`SIGTERM` gracefully.

## Key Future Design Notes (Not Yet Implemented)

- **Horizontal scale-out (G1):** Adding a Redis pub/sub adapter inside `server/src/websocket/` will let multiple Node instances fan out balls and chat messages across all connected clients.
- **Non-blocking AI (M6a):** Ball persistence and WebSocket broadcast happen first; Gemini commentary runs asynchronously afterward and updates/augments the ball record without delaying live delivery.
- **Deterministic Ask the Match (M6b):** Queries aggregate stored MongoDB ball/match data first and pass only verified facts to Gemini with strict grounding rules (refuse questions unanswerable from stored data).
