# Phase 4 Report — Realtime WebSocket Hub, Reconnection Replay & Live Client Integration (M3)

**Date:** 2026-12-26  
**Repository:** `https://github.com/AdaPoojitha/Krikbuzz-Live.git`  
**Previous Verified Commit:** `0e69974`  
**Scope:** Native `ws` hub attached to the single HTTP server, exact `/ws?matchId=<id>&since=<seq>` contract, race-free replay/live transition, heartbeat & backpressure handling, `2800ms` simulator tuning, React `useMatchSocket` hook replacing REST polling, automated WS integration & adversarial race tests, 50-client load & reconnect test, and bounded live Atlas transaction + WS smoke test.  
*(No predictions, chat, AI, or Redis scaling implemented yet.)*

---

## 1. Exact WebSocket Endpoint & Message Example

- **Endpoint:** `ws(s)://<same-origin-host>/ws?matchId=<id>&since=<seq>`
- **Public access:** No Bearer token required to subscribe to match updates.
- **Missing `since` default:** When `since` is omitted, subscription begins from the match's **current committed `lastSeq`** (live-only from connect time forward). Pass `since=0` to explicitly replay the entire history from `seq=1`.
- **Invalid params / unknown match:** Missing `matchId` or invalid `since` → HTTP `400`; unknown `matchId` → HTTP `404`.
- **Added dependency:** `ws@8.23.4` (`server`).

Canonical ball payload (top-level `type`, `matchId`, and integer `seq`):
```json
{
  "type": "ball",
  "matchId": "demo",
  "seq": 101,
  "cycleId": "demo-c1",
  "cycleNumber": 1,
  "innings": 1,
  "over": 17,
  "delivery": 5,
  "legal": true,
  "batter": "V. Kohli (Sim)",
  "bowler": "M. Starc (Sim)",
  "runsOffBat": 4,
  "extras": 0,
  "extraType": null,
  "totalRuns": 4,
  "wicket": { "isWicket": false, "type": null, "batterOut": null },
  "scoreAfter": { "runs": 134, "wickets": 4, "legalBalls": 101, "overs": "16.5", "runRate": 7.96, "innings": 1, "target": null },
  "timestamp": "2026-12-26T12:53:30.000Z",
  "publishedAt": 1766753610002
}
```
*(Live broadcasts include `publishedAt` epoch ms for same-host latency measurement.)*

---

## 2. Race-Free Replay & Live Broadcast Algorithm

1. Register the socket in `rooms.get(matchId)` immediately in **`mode = 'replaying'`** *before* any async DB read.
2. Buffer every committed `ball` event emitted on `matchEventBus` while replay runs (capped at `5000` messages / `4 MiB`; disconnects with `1013` if exceeded rather than silently dropping deliveries).
3. Query `Match.lastSeq` as a consistent committed **high-water mark** (guaranteed atomic with `Ball` inserts via MongoDB transaction).
4. Stream stored balls (`since < seq <= highWaterSeq`) in ascending order via Mongoose cursor (`batchSize: 100`).
5. **Synchronously** (no `await`s inside!) sort & drain `client.buffer`, deduplicating any `seq <= client.lastSentSeq`, then atomically switch `client.mode = 'live'`.
6. Live broadcasts serialize JSON **once per match room**, verify `readyState === OPEN`, enforce `bufferedAmount <= 1 MiB` (slow consumers close with `1013` so healthy clients never block), and heartbeat ping/pong clears dead sockets.

---

## 3. Frontend Reconnection Strategy (`client/src/hooks/useMatchSocket.js`)

- Fetches initial scoreboard snapshot (`GET /api/matches`) and only the recent 24-ball window (no full archive download on normal load).
- Connects `/ws?matchId=demo&since=<seq>` scoped per `matchId` (persisted in `localStorage` under `krikbuzz_last_seq_<matchId>`).
- Exponential backoff (`500ms → 15s` max) + random jitter on unexpected disconnects.
- Strict single-socket guard and cleanup safe under React `StrictMode`.
- Deduplicates `seq <= lastSeq`; detects gaps (`seq > lastSeq + 1`) and reconnects cleanly from `lastSeq`.
- Accessible `role="status" aria-live="polite"` connection badge (`Connecting…`, `WebSocket Live`, `Reconnecting…`, `Disconnected`) without spamming screen readers on every delivery.

---

## 4. Verification Results (Clearly Separated by Scope)

### A. Unit & Isolated Replica-Set Integration Tests (`npm test`)
| Test File | Scope | Tests | Result |
| --- | --- | --- | --- |
| `tests/scoringEngine.test.js` | Pure unit | 11 | **PASS** |
| `tests/health.test.js` | HTTP contract | 2 | **PASS** |
| `tests/auth.test.js` | Isolated MongoDB (`8.0.12`) | 10 | **PASS** |
| `tests/simulation.test.js` | Isolated `MongoMemoryReplSet` (real tx) | 7 | **PASS** |
| `tests/wsHub.test.js` | Isolated `MongoMemoryReplSet` + real `ws` clients (incl. adversarial mid-replay race & `1013` backpressure) | 7 | **PASS** |
| **Total** | | **37 / 37** | **PASS (`10.13s`)** |

### B. 50-Client Local Load & Reconnection Test (`scripts/ws-load-test.mjs` / `npm run test:ws-load`)
Target: `http://127.0.0.1:5000` (real `server/src/index.js`, `NODE_ENV=production`, `SIMULATOR_INTERVAL_MS=2800`, isolated `MongoMemoryReplSet`):
- **Clock sync note:** Same-host local run — `publishedAt → receivedAt` reflects true server-publication-to-client-receipt latency. Remote runs must not treat cross-host clock skew as exact server latency.
- **Live Fan-Out:**
  - Connected clients: **`50`**
  - Expected deliveries: **`1000`** (`50 × 20`)
  - Total received: **`1000`** (**100%**)
  - Missing: **`0`** | Duplicates: **`0`** | Out-of-order: **`0`**
  - Latency (`n = 1000` samples): min **`0 ms`**, avg **`1.27 ms`**, p50 **`1 ms`**, p95 **`3 ms`**, max **`5 ms`**
  - Over `1000ms`: **`0`**
- **Reconnection Catch-Up (mid-stream):**
  - Dropped & reconnected: **`10`** clients (after `5` missed balls; healthy `40` clients stayed live)
  - Catch-up goal seq: **`26`**
  - Missing: **`0`** | Duplicates: **`0`** | Out-of-order: **`0`**
  - `healthyClientsRemainedLive`: **`true`**
- **2800ms Simulator Interval Stats (`26` balls, `25` intervals):**
  - min: **`2796 ms`**, avg: **`2807.2 ms`**, max: **`2819 ms`** (`allUnder3000ms: true`)

### C. Live MongoDB Atlas Cloud Smoke Test (Non-Destructive)
Started real server against configured local `.env` Atlas database, observed 3 real transactional balls, verified WS + REST replay, stopped cleanly (zero deletions):
- `demoInitialized`: **`true`** (`startLastSeq: 0`)
- `wsReceivedCount`: **`3`**, `wsSeqs`: **`[1, 2, 3]`** (`wsIncreasing: true`)
- `wsPublishLatenciesMs`: **`[2, 0, 0]` ms**
- `atlasCommitIntervalsMs`: **`[2862, 2748]` ms** (comfortably `<3000ms` over real Atlas TLS!)
- `restReplayStatus`: **`200`**, `restReplaySeqs`: **`[1, 2, 3]`**, `restReplayMatchesWs`: **`true`**
- `serverLeakedUri`: **`false`**, `serverStderr`: **`""`**

### D. Build, Audits & Future Public URL Tests
- `npm run build`: **PASS** (Vite `v7.3.8`, `33 modules`, `873ms`)
- `npm audit` & `npm audit --omit=dev`: **PASS** (`found 0 vulnerabilities`)
- **GitHub Actions Node 22 CI:** Cannot be queried from this offline sandbox; verify directly at `https://github.com/AdaPoojitha/Krikbuzz-Live/actions`.
- **Deployed public URL tests:** Not executed yet (deployment planned after mandatory features are complete).

---

## 5. Updated Storage Capacity & Deployment Review (`2800ms` Interval)

- Horizon: **Dec 26, 2026 → Jan 31, 2027 (36 days = 3,110,400 seconds)**
- Deliveries / day: `86,400 / 2.8 ≈` **`30,857 balls/day`**
- Total deliveries (36 days): **`1,110,857 balls`** (no deletion policy — full replay preserved)
- Measured avg BSON doc size: **`413 bytes`**
- Uncompressed BSON data: **`458.8 MB`**
- Estimated uncompressed 3 indexes (`~200–250 B/doc`): **`~222–278 MB`**
- **Total uncompressed BSON + indexes:** **`~681–737 MB`** *(before `users`, `predictions`, `chatmessages`)*
- **Atlas M0 (512 MB) verdict:** **Insufficient** for unbounded 36-day 24/7 operation counting uncompressed BSON + indexes. Recommend **Atlas Flex / M10 (≥2–10 GB)** — do not purchase or deploy yet.
- **Hosting notes:** Single always-on Node.js instance supporting HTTPS/WSS upgrades and continuous simulator loop. Redis pub/sub (G1) remains optional future scaling once mandatory features complete.

---

## 6. Simple-English Interview Explanation
- **Why not just run the DB query first and then add the client to the WebSocket room?** If a ball commits *between* the DB query finishing and adding the client, the fan misses that ball forever. By adding the client to the room *first* in `replaying` mode, buffering live arrivals, streaming `since < seq <= highWater`, and then draining the buffer synchronously with deduping, zero balls can ever slip through or duplicate.
- **Why serialize the live JSON once per room?** With 50 (or 5,000) fans watching the same match, converting the ball object to a JSON string once instead of once per socket saves huge CPU and GC overhead.
- **Why close slow clients (`1013`)?** One fan on a stalled 2G connection shouldn't eat server RAM or slow down everyone else. Because every fan stores their last `seq`, disconnecting them safely lets them reconnect and catch up cleanly with zero lost deliveries.
