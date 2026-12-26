# Phase 3 Report — Cricket Ball Simulator, Persistent Live Feed & Scoring Engine (M2)

**Date:** 2026-12-26  
**Repository:** `https://github.com/AdaPoojitha/Krikbuzz-Live.git`  
**Previous Verified Commit:** `686285f`  
**Scope:** `Match` & `Ball` models, pure deterministic T20 scoring engine, transactional always-live `demo` simulator (`3000ms`), internal post-commit event bus, exact match/balls/simulate REST APIs, polling scoreboard UI, isolated replica-set tests, and live 20-ball verification.  
*(No WebSocket hub, predictions, chat, or AI implemented yet.)*

---

## 1. Data Models & Indexes

### `Match` (`server/src/models/Match.js`, collection: `matches`)
- Unique index on `{ matchId: 1 }` (`"demo"`).
- Stores teams/illustrative rosters (`India` vs `Australia`, clearly flagged `simulated: true`), `status`, `cycleId` (`demo-c1`, `demo-c2`, ...), `cycleNumber`, `innings` (`1 | 2`), `battingTeam`, `bowlingTeam`, `score` (`runs`, `wickets`, `legalBalls`, `overs`, `runRate`), `innings1Summary`, `target`, `striker`, `nonStriker`, `currentBowler`, `currentOverRuns`, `currentOverDelivery`, `batterStats`, `bowlerStats`, `result`, and strictly monotonic global `lastSeq` (**never reset across cycles**).

### `Ball` (`server/src/models/Ball.js`, collection: `balls`)
- Stores `matchId`, `seq`, `cycleId`, `cycleNumber`, `innings`, `over`, `delivery`, `legal`, `batter`, `bowler`, `runsOffBat`, `extras`, `extraType` (`wide | noball | null`), `totalRuns`, `wicket` (`isWicket`, `type`, `batterOut`), `scoreAfter`, and `timestamp`.
- **Unique compound index:** `{ matchId: 1, seq: 1 }` (duplicate-free, strictly ordered replay).
- **Query index:** `{ matchId: 1, cycleId: 1, innings: 1, over: 1 }` (supports Phase 5 prediction window scoring).
- **Historical retention:** No balls are deleted and `seq` never resets.

---

## 2. Cricket Scoring Rules & Documented Simplifications

Implemented in pure, side-effect-free `server/src/utils/scoringEngine.js`:
- **Overs notation:** `formatOvers(legalBalls)` → `Math.floor(n/6).${n%6}` (`29` → `"4.5"`, `30` → `"5.0"`, never `"4.6"`).
- **Run rate:** `legalBalls === 0 ? 0 : Number(((totalRuns * 6) / legalBalls).toFixed(2))`.
- **Six legal deliveries complete an over**, rotating strike at end of over and rotating to the next bowler (5 designated bowlers cycling).
- **Odd runs off the bat (1, 3)** rotate strike.
- **Innings lifecycle:** ends at `10` wickets or `120` legal balls (`20.0` overs). Innings 2 target = `innings1.runs + 1`. Chase ends immediately when `runs >= target`.
- **Automatic loop:** on match completion, immediately initializes `cycleNumber + 1` (`demo-c2`, ...) while **preserving global `lastSeq`**.
- **Documented simplifications:**
  - Wides: `+1` extra, illegal, does not increment legal balls or batter balls faced.
  - No-balls: `+1` extra, illegal, does not increment legal balls (no free-hit rule in v1).
  - Dismissals subset: `bowled`, `caught`, `lbw` (credited to bowler) and `run out` (not credited to bowler; striker dismissed).

---

## 3. Simulator, Transactions & Event Bus

- **Serialization mutex (`withMatchLock`):** Guarantees automatic ticks, concurrent `POST /api/matches/:id/simulate` admin requests, and future Phase 5 prediction-lock checks cannot race.
- **MongoDB transactions:** `Ball.create([ball], { session })` and `matchDoc.save({ session })` commit atomically inside `session.withTransaction(...)`.
- **Post-commit events (`server/src/events/matchEvents.js`):** Emits canonical `ball` event (`{ type: "ball", matchId, seq, ... }`) plus `over_started`, `over_completed`, `innings_completed`, and `match_completed` **strictly after** the transaction commits.
- **Automatic scheduler (`server/src/simulator/matchSimulator.js`):** Chained `setTimeout` (`SIMULATOR_INTERVAL_MS=3000` default) prevents overlapping async ticks and stops cleanly on `SIGINT`/`SIGTERM`.

---

## 4. Exact API Contracts & Examples

- **`GET /api/matches`** (public) → `200 { "matches": [ { "id": "demo", "matchId": "demo", ... } ] }`
- **`GET /api/matches/:id/balls?since=<seq>`** (public) → `200 { "balls": [ ... ] }`
  - Missing `since` defaults to `0` (returns all stored balls in ascending `seq` order).
  - Invalid `since` (`-1`, `1.5`, `abc`, overflow) → `400`. Unknown match → `404`.
  - Streams via MongoDB cursor on `{ matchId: 1, seq: 1 }` with **zero silent truncation**.
- **`POST /api/matches/:id/simulate`** (admin Bearer JWT only)
  - Missing token → `401`. Fan token → `403`. Unknown match → `404`. Invalid optional `outcome` → `400`.
  - Admin with optional `{ "outcome": "four" }` → `201 { "ball": {...}, "match": {...} }`.

---

## 5. Automated Test Results

All transactional integration tests executed against a real isolated **`MongoMemoryReplSet`** (single-node WiredTiger replica set reusing local MongoDB `8.0.12`), NOT mocked Mongoose and NOT production Atlas.

| Test File | Tests | Result | Duration |
| --- | --- | --- | --- |
| `tests/scoringEngine.test.js` (pure unit) | 11 | **PASS** | `13ms` |
| `tests/health.test.js` (regression) | 2 | **PASS** | `43ms` |
| `tests/simulation.test.js` (replica-set transactions + APIs + simulator) | 7 | **PASS** | `3951ms` |
| `tests/auth.test.js` (Phase 2 regression) | 10 | **PASS** | `3516ms` |
| **Total** | **30 / 30** | **PASS** | `10.85s` |

---

## 6. Actual Live Verification Measurements

Executed against real `server/src/index.js` (`NODE_ENV=production`) backed by an isolated `MongoMemoryReplSet` with default `SIMULATOR_INTERVAL_MS=3000`:

| Metric | Actual Measured Value | Status |
| --- | --- | --- |
| `demo` match auto-created | `true` (`initialLastSeq: 0`) | PASS |
| Consecutive automatic balls observed | `20` (`seq` `1` → `20`, strictly sequential) | PASS |
| Delivery intervals (`n = 19`) | min **`2998 ms`**, avg **`3009.1 ms`**, max **`3019 ms`** | PASS |
| Scoreboard exact match (`runs/wickets/legal/overs/RR`) | `{ 21, 2, 17, "2.5", 7.41 }` == expected | PASS |
| REST replay `?since=10` | `10` balls, starts at `11`, strictly ascending | PASS |
| Restart persistence | Before: `20` → immediate restart: `20` → next tick: `21` | PASS |
| Admin `/simulate` check | unauth `401`, fan `403`, admin `201` (`runsOffBat: 6`, `seq: 22`) | PASS |
| Server stderr | empty (`""`) on both runs | PASS |
| Live Atlas connectivity (`npm run verify:atlas`) | `pingOk: true`, `hasUniqueEmailIndex: true`, `userCount: 1` (read-only) | PASS |
| `npm run build` | Vite `v7.3.8`: `32 modules`, built in `818ms` | PASS |
| `npm audit` & `npm audit --omit=dev` | `found 0 vulnerabilities` | PASS |

---

## 7. Storage Capacity Planning (Dec 26, 2026 → Jan 31, 2027 = 36 Days)

Measured directly from the live 20-ball MongoDB collection (`collStats('balls')`):
- **Measured BSON avg document size:** **`413 bytes`**
- **Sample serialized JSON size:** **`456 bytes`**
- **Indexes on `balls`:** `_id_`, `{ matchId: 1, seq: 1 }` (unique), `{ matchId: 1, cycleId: 1, innings: 1, over: 1 }`

### 36-Day Unbounded Growth Projection (No Ball Deletion)
- Delivery rate: 1 ball / 3s = `20/min` = `1,200/hr` = **`28,800 balls/day`**
- Total over 36 days: `28,800 × 36 =` **`1,036,800 ball documents`**
- Raw BSON data (`413 B × 1,036,800`): **`428.2 MB`** (~`408.4 MiB`)
- Uncompressed estimate incl. 3 indexes (`~200–250 B/doc`): **`~635–687 MB`**
- Typical WiredTiger compressed size on disk (~2×): **`~320–400 MB`** *(before adding `users`, `predictions`, and `chatmessages`)*

### Atlas M0 (512 MB) Verdict
- **No deletion policy implemented** (preserves full historical replay contract).
- **Atlas M0 free tier (512 MB) is tight and likely insufficient** for unbounded 24/7 operation through January 31 once indexes, chat messages, predictions, and users are included.
- **Recommended production capacity:** **Atlas Flex / M10 (≥2 GB–10 GB storage)** for uninterrupted 36-day 24/7 evaluation without deleting historical deliveries.

---

## 8. Known Limitations
- **Simplified cricket rules** listed in Section 2 (no free-hit on no-ball, striker run-out simplification, 5 fixed bowlers cycling).
- **UI uses REST polling (2s)** temporarily; Phase 4 will replace polling with native WebSockets (`/ws?matchId=<id>&since=<seq>`).
- **Local Node version** is `v25.6.1`; GitHub Actions CI verifies Node `22` LTS on push.
- **Single-instance mutex** (`withMatchLock`) protects one Node process; multi-instance scaling (G1) will use Redis pub/sub / distributed coordination.

---

## 9. Simple-English Interview Explanations
- **Why keep `scoringEngine.js` pure (no Mongoose/HTTP inside)?** Pure functions are instant to test (`11` unit tests ran in `13ms`), predictable, and impossible to break by database glitches.
- **Why use a MongoDB transaction for every ball?** Writing the `Ball` doc and updating `Match.lastSeq` / score must succeed or fail **together**. If anything crashes midway, the transaction rolls back so the scoreboard and ball feed never disagree—and no event is broadcast.
- **Why chained `setTimeout` instead of `setInterval`?** If one database write runs slow, `setInterval` stacks overlapping ticks that can race. Chained `setTimeout` waits for the current tick to finish before scheduling the next one.
- **Why stream `GET /api/matches/:id/balls?since=<seq>`?** With 1,000,000+ historical balls, loading them all into one JS array could blow up server RAM. Streaming via a Mongoose cursor writes JSON directly to the HTTP socket in constant memory without dropping a single ball.
