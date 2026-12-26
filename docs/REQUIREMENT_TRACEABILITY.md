# Requirement Traceability Matrix — Krikbuzz Live

**Date:** 2026-12-26  
**Repository:** `https://github.com/AdaPoojitha/Krikbuzz-Live.git`  
**Previous Verified Commit:** `116d25a`

---

## Mandatory Requirements (M1–M7)

| ID | Requirement | Implementation Files | Automated Tests | Actual Integration Verification | Status | Limitations / Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **Health** | `GET /api/health` → `{"status":"ok"}` | `server/src/routes/health.routes.js`, `server/src/controllers/health.controller.js` | `tests/health.test.js` (2 tests) | Live QA contract run (`200`, exact `{"status":"ok"}`) | **PASS** | — |
| **M1** | Auth & server-side roles (`fan`/`admin`), Bearer JWT | `server/src/models/User.js`, `server/src/services/auth.service.js`, `server/src/middleware/auth.js`, `server/src/controllers/auth.controller.js`, `server/src/scripts/seedAdmin.js`, `client/src/context/AuthContext.jsx`, `client/src/components/AuthPanel.jsx` | `tests/auth.test.js` (10 tests) | Live Atlas ping + admin seed (`userCount: 1`); live QA signup/login/401/403/201; headless Chrome Auth modal & signup | **PASS** | Uses `localStorage` bearer token (required by `{ token, user }` contract); documented XSS mitigations |
| **M2** | Always-live `demo` simulator (`<=3s`, loop forever), persistent `seq`, accurate runs/wickets/overs/RR | `server/src/models/Match.js`, `server/src/models/Ball.js`, `server/src/utils/scoringEngine.js`, `server/src/services/simulation.service.js`, `server/src/simulator/matchSimulator.js`, `server/src/controllers/match.controller.js` | `tests/scoringEngine.test.js` (11), `tests/simulation.test.js` (7) | Live 20-ball run (`2800ms` default avg `2806.7ms`, all `<3000ms`), restart persistence, live Atlas 3-ball tx smoke test | **PASS** | Simplified dismissal/no-ball rules documented in `PHASE_03_REPORT.md` |
| **M3** | Realtime WS `/ws?matchId=<id>&since=<seq>` within 1s; ordered catch-up replay before live | `server/src/websocket/wsHub.js`, `client/src/hooks/useMatchSocket.js`, `scripts/ws-load-test.mjs` | `tests/wsHub.test.js` (7 tests incl. adversarial mid-replay race & `1013` backpressure) | 50-client local load test (`1000/1000`, `0` missing/dup/out-of-order, max **`6ms`**), 10-client reconnect catch-up, live Atlas WS | **PASS (local)** | Public deployed URL latency check pending deployment |
| **M4** | Pre-over predictions (`0-5`, `6-10`, `11+`), locked at over start, 1/fan/over, 10/3/0 scoring, live leaderboard | `server/src/models/Prediction.js`, `server/src/utils/predictionScoring.js`, `server/src/services/prediction.service.js`, `server/src/controllers/prediction.controller.js`, `client/src/components/PredictionPanel.jsx`, `client/src/components/LeaderboardPanel.jsx` | `tests/predictionScoring.test.js` (3), `tests/predictions.test.js` (5) | Live 2-fan over test (`p1: 201`, `p2: 201`, dup `409`, late `409`, Alpha `10/10`, Beta `3/3`, WS leaderboard, restart zero double-score) | **PASS** | Incomplete final over voids (`0` pts); isolated in `voidPendingPredictions` |
| **M5** | Realtime fan chat, `5 msg / 10s` rolling limit, AI moderation blocking abuse (`422`) | `server/src/models/ChatMessage.js`, `server/src/middleware/chatRateLimit.js`, `server/src/services/gemini.service.js`, `server/src/services/moderation.service.js`, `server/src/controllers/chat.controller.js`, `client/src/components/FanChat.jsx` | `tests/chat.test.js` (5 tests — mocked AI) | Live `gemini-3.5-flash-lite` smoke test (safe `201`, attack `422`, injection `422`, 6th `429` in `4ms`, blocked excluded from WS) | **PASS** | In-memory rate limiter resets on restart (single-instance) |
| **M6a** | One line of AI commentary per ball, ball-data only, never blocking live feed | `server/src/models/Ball.js`, `server/src/utils/commentaryValidator.js`, `server/src/services/aiCoordinator.js`, `server/src/services/commentary.worker.js` | `tests/aiFeatures.test.js` (5 tests — mocked AI) | 10-ball live check (`10/10`, publish latency `0–3ms`) + 3-min sustained run (`62/64` = `96.9%`, `0` hallucinations, `2` retryable failures, `0` fans connected) | **PASS (with tuning note)** | Actual batch util `1.03` balls/batch due to `400ms` wake-up; increase wait to reduce daily API calls |
| **M6b** | "Ask the Match" grounded in stored data, never invents numbers, refuses unsupported | `server/src/services/matchStats.service.js`, `server/src/services/ask.service.js`, `server/src/controllers/ask.controller.js`, `client/src/components/AskMatchPanel.jsx` | `tests/aiFeatures.test.js` | Live Gemini QA check (exact `{"answer":"..."}`, exact top scorer & RR, external & injection refused); clicked in headless Chrome | **PASS** | `verified_data_fallback` used if Gemini is down (not labeled as AI) |
| **M7** | Responsive mobile-first UI, loading/empty/error states, keyboard & screen-reader basics | `client/index.html`, `client/src/index.css`, `client/src/App.jsx`, `client/src/components/*.jsx` | `npm run build` (`38` modules) | Isolated headless Chrome QA across `320`, `375`, `390`, `768`, `1024`, `1440` (`0` overflow, `0` console/page errors, real screenshots); caught & fixed mid-over batter/bowler live sync bug | **PASS** | Manual human screen-reader pass recommended before final demo |

---

## Good-to-Have Requirements (G1–G2)

| ID | Requirement | Status | Notes |
| --- | --- | --- | --- |
| **G1** | Scale WebSocket hub across 2 instances with Redis pub/sub | **PENDING (Optional)** | Architecture ready (`matchEventBus` seam), intentionally not implemented |
| **G2** | AI innings summary with 3 highlights when innings ends | **PENDING (Optional)** | Intentionally deferred to keep M6 stable |

---

## Bonus Features

| Feature | Status |
| --- | --- |
| Push notifications for wickets | **PENDING (Optional)** |
| Offline scorecard PWA | **PENDING (Optional)** |
| Voice "Ask the Match" | **PENDING (Optional)** |
