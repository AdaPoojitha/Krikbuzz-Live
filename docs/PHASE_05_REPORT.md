# Phase 5 Report — Predictions & Live Leaderboard (M4)

**Date:** 2026-12-26  
**Repository:** `https://github.com/AdaPoojitha/Krikbuzz-Live.git`  
**Previous Verified Commit:** `bba8318`  
**Scope:** Persistent `Prediction` model, exact `POST /api/matches/:id/predictions` and `GET /api/matches/:id/leaderboard` contracts, mutex-locked prediction windows, pure scoring matrix, idempotent non-blocking settlement with restart recovery, realtime WS leaderboard & window updates, React prediction/leaderboard UI, automated tests, live 2-fan test, and 50-client WS load regression.  
*(No fan chat, AI, or Redis implemented yet.)*

---

## 1. Data Model & Indexes (`server/src/models/Prediction.js`)

Fields: `userId`, `matchId`, `cycleId`, `innings` (`1 | 2`), `over` (`1..20`), `bucket` (`'0-5' | '6-10' | '11+'`), `status` (`'pending' | 'settled' | 'void'`), `actualRuns`, `actualBucket`, `points`, `createdAt`, `settledAt`.

Indexes:
- **Unique:** `{ userId: 1, matchId: 1, cycleId: 1, innings: 1, over: 1 }` — prevents duplicates even under concurrent requests while isolating predictions across repeated `demo` cycles.
- **Settlement/recovery:** `{ matchId: 1, status: 1, cycleId: 1, innings: 1, over: 1 }`
- **Leaderboard aggregation:** `{ matchId: 1, status: 1, userId: 1 }`

---

## 2. Over Numbering, Window & Locking Policy

- Public over numbering is **1-indexed** (`over = Math.floor(legalBalls / 6) + 1`, range `1..20`).
- **Locked on first delivery (even wide or no-ball!):** `overStarted = currentOverDelivery > 0`.
  - Before the first delivery of over `K` (`currentOverDelivery === 0`), **over `K` is open**.
  - Once the first delivery of over `K` commits (legal, wide, OR no-ball), **over `K` is locked (`409 OVER_LOCKED`)** and **over `K + 1`** becomes eligible (up to over `20`).
- **Race prevention:** `submitPrediction()` and `simulateNextDelivery()` share `withMatchLock(matchId)`, making prediction/first-delivery races mathematically impossible.
- **Documented incomplete-over policy (isolated in `voidPendingPredictions`):** Complete overs (`>= 6` legal balls) settle normally; abandoned/unplayed windows and incomplete final overs when an innings ends early are marked **`void`** (`0` points) and excluded from leaderboard totals.

---

## 3. Scoring Matrix (`server/src/utils/predictionScoring.js`)

Total runs **include all extras** (wides and no-balls):
- `0–5` → `'0-5'`
- `6–10` → `'6-10'`
- `11+` → `'11+'`

| Predicted \ Actual | `0-5` | `6-10` | `11+` |
| --- | --- | --- | --- |
| **`0-5`** | **10** | 3 | 0 |
| **`6-10`** | 3 | **10** | 3 |
| **`11+`** | 0 | 3 | **10** |

---

## 4. API & Event Contracts

### `POST /api/matches/:id/predictions` (Bearer required)
Request: `{ "innings": 1, "over": 2, "bucket": "6-10" }` (strips forged `userId`, `cycleId`, `points`, `status`).  
Response (`201 Created`): `{ "prediction": { ... }, "window": { ... } }`.  
Errors: `401` missing/invalid JWT, `404` unknown match, `400` invalid input / distant future over (`OVER_NOT_YET_OPEN`), `409` duplicate (`DUPLICATE_PREDICTION`) or locked/started/past over (`OVER_LOCKED`).

### `GET /api/matches/:id/leaderboard` (Public)
Cumulative across settled predictions for the public `matchId`. Tie-break: `points DESC, correctPredictions DESC, totalPredictions DESC, userId ASC`. Never exposes `email` or `passwordHash`.
```json
{
  "matchId": "demo",
  "leaderboard": [
    { "rank": 1, "userId": "...", "name": "Ananya", "points": 10, "totalPredictions": 1, "correctPredictions": 1 }
  ]
}
```

### UI Helper Endpoints (Non-breaking additions)
- `GET /api/matches/:id/predictions/window` (public)
- `GET /api/matches/:id/predictions/me` (Bearer)

### WebSocket Non-Ball Events
- `{ "type": "leaderboard", "matchId": "demo", "leaderboard": [...] }`
- `{ "type": "prediction_window", "matchId": "demo", "window": {...} }` *(emitted only when window state transitions, keeping WS traffic lean!)*
- Neither event consumes ball `seq` numbers or enters ball replay buffers.

---

## 5. Settlement Idempotency & Crash Recovery

- `over_completed` triggers async `setImmediate` settlement so committed ball WS broadcasts are **never delayed**.
- Settlement computes `actualRuns` strictly from persisted `Ball` documents (`sum(totalRuns)`).
- Conditional MongoDB update `{ _id, status: 'pending' }` guarantees zero double-scoring under concurrent/repeated settlement calls.
- `voidPendingPredictions()` checks `legalCount >= 6` per group so simultaneous `over_completed` + `innings_completed` events never race to void a completed over.
- `recoverPendingPredictions()` executes automatically on server startup to settle completed unsettled overs or void abandoned ones.

---

## 6. Actual Test & Verification Results

| Check | Result |
| --- | --- |
| `npm test` (`7` files: pure unit + isolated `MongoMemoryReplSet` + real `ws`) | **PASS** — **`45 / 45`** tests passed in `10.25s` (`predictionScoring` `3`, `scoringEngine` `11`, `health` `2`, `auth` `10`, `simulation` `7`, `wsHub` `7`, `predictions` `5`) |
| **Live 2-fan integration test** (real server, `1200ms` interval, 2 accounts) | **PASS** — `p1: 201`, `p2: 201`, duplicate `409`, late after start `409`, over had `7` deliveries (`6` legal, `3` runs → `'0-5'`), Alpha expected `10` == actual `10`, Beta expected `3` == actual `3`, `wsLeaderboardReceived: true`, `noDoubleScoreAfterRestart: true`, zero stderr |
| **50-client WS load regression** (with predictions & leaderboard active, `2800ms`) | **PASS** — `50` clients, **`1000 / 1000`** balls, `0` missing, `0` dup, `0` out-of-order. Latency: min **`0 ms`**, avg **`2.06 ms`**, p50 **`2 ms`**, p95 **`4 ms`**, max **`6 ms`**, `>1000ms`: **`0`**. Reconnect (`10` clients, `seq 26`): `0` missing/dup/out-of-order. Intervals (`n=25`): min `2800ms`, avg `2809.4ms`, max `2815ms` (`allUnder3000ms: true`). |
| `npm run verify:atlas` (non-destructive) | **PASS** — `pingOk: true`, `hasUniqueEmailIndex: true`, `userCount: 1` |
| `npm run build` | **PASS** — Vite `v7.3.8`, `35` modules, `1.01s` |
| `npm audit` & `npm audit --omit=dev` | **PASS** — `found 0 vulnerabilities` |

---

## 7. Known Limitations
- Incomplete final over voids (`0` pts) per documented interpretation; isolated cleanly in `voidPendingPredictions`.
- Single-instance `withMatchLock`; multi-instance scaling (G1) will require distributed coordination + Redis pub/sub.
- GitHub Actions Node 22 CI results should be viewed directly on GitHub (`/actions`).

---

## 8. Simple-English Interview Explanation
- **How do we stop a fan from sneaking in a prediction right as ball 1 lands?** Both `POST /predictions` and the ball simulator acquire the same per-match lock (`withMatchLock`). Only one runs at a time, and we check `currentOverDelivery > 0` inside the lock so even a wide or no-ball locks the over immediately.
- **How do we prevent double-scoring points?** Every settlement update filters on `{ _id, status: 'pending' }`. Even if two workers settle the same over at the exact same millisecond, MongoDB modifies the document only once.
- **Why include `cycleId` in the unique index?** Because `demo` loops forever, Over 1 happens in `demo-c1`, `demo-c2`, `demo-c3`, etc. Including `cycleId` lets fans predict Over 1 in every new match cycle without colliding with earlier cycles, while the leaderboard sums settled points across the whole `demo` match.
