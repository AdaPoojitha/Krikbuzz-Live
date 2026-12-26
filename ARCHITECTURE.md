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

## Production Flow (Single Service)

```mermaid
flowchart LR
    Fan["Fan Browser (Mobile / Desktop)"]
    Server["Single Node.js Process (Express + ws on $PORT)"]
    Static["client/dist Static Bundle"]
    API["/api/* REST Controllers"]
    Hub["/ws Hub (Phase 3)"]
    Sim["Ball Simulator (id: demo, Phase 3)"]
    DB["MongoDB Atlas (Phase 2+)"]
    LLM["Gemini API (Phase 5+)"]

    Fan -->|"HTTPS / WSS (same origin)"| Server
    Server --> Static
    Server --> API
    Server --> Hub
    Sim -->|"persist ball + seq"| DB
    Sim -->|"broadcast <1s"| Hub
    Sim -.->|"async non-blocking commentary"| LLM
    API --> DB
    API -.->|"moderation / Q&A"| LLM
```

## Modular Backend Architecture (`server/src/`)

| Directory | Responsibility |
| --- | --- |
| `config/` | Environment loading and Zod schema validation (`env.js`). Database connection added in Phase 2. |
| `controllers/` | Thin HTTP request/response handlers (`health.controller.js`). |
| `routes/` | Express routers mounted under `/api`. |
| `services/` | Core business logic separated from HTTP transport (Phase 2+). |
| `models/` | Mongoose schemas with indexes for `User`, `Match`, `Ball`, `Prediction`, `ChatMessage` (Phase 2+). |
| `middleware/` | Cross-cutting middleware: `notFound.js`, `errorHandler.js` (later: JWT auth, role guard, chat rate limit). |
| `websocket/` | Native `ws` server attached to Node's `http.Server` on `/ws` supporting `?matchId=<id>&since=<seq>` replay before live fan-out (Phase 3). |
| `simulator/` | Always-live ball generator for match `demo` (≥1 ball every 3s, looping forever) (Phase 3). |
| `utils/` | Pure reusable helpers (cricket overs/run-rate math, validation helpers, etc.). |

## Separation of `app.js` and `index.js`

- `server/src/app.js` exports `createApp({ env })` **without calling `server.listen()`**. This lets Supertest invoke Express routes directly in memory with zero port conflicts.
- `server/src/index.js` loads validated env vars, creates `http.createServer(app)`, reserves the Phase 3 WebSocket upgrade attachment point, binds `PORT`, and handles `SIGINT`/`SIGTERM` gracefully.

## Key Future Design Notes (Not Yet Implemented)

- **Horizontal scale-out (G1):** Adding a Redis pub/sub adapter inside `server/src/websocket/` will let multiple Node instances fan out balls and chat messages across all connected clients.
- **Non-blocking AI (M6a):** Ball persistence and WebSocket broadcast happen first; Gemini commentary runs asynchronously afterward and updates/augments the ball record without delaying live delivery.
- **Deterministic Ask the Match (M6b):** Queries aggregate stored MongoDB ball/match data first and pass only verified facts to Gemini with strict grounding rules (refuse questions unanswerable from stored data).
