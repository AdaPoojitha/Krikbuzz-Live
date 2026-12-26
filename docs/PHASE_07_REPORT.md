# Phase 7 Report — AI Commentary & Ask the Match (M6)

**Date:** 2026-12-26  
**Repository:** `https://github.com/AdaPoojitha/Krikbuzz-Live.git`  
**Previous Verified Commit:** `652bd36`  
**Scope:** Compact `Ball.commentary` fields + partial index, `aiCoordinator.js`, strict `commentaryValidator.js`, non-blocking batched `CommentaryWorker` with crash recovery, WS `commentary` broadcasts, deterministic `matchStats.service.js`, grounded `POST /api/matches/:id/ask` (`{ "answer": "..." }`), React commentary & `AskMatchPanel.jsx` UI, mocked tests, live 10-ball Gemini verification, and 50-client real-AI WS load test.  
*(Optional G2 innings summary deferred cleanly to keep M6 laser-focused and rock-solid.)*

---

## 1. Commentary Worker, Batching & Recovery

- **Extended `Ball` schema (`server/src/models/Ball.js`):** Added compact `commentary` subdocument (`text`, `status`: `pending | processing | completed | failed`, `model`, `generatedAt`, `attempts`, `nextRetryAt`, `lastError`) + **partial index** indexing ONLY unfinished deliveries (zero index overhead once completed!).
- **Async batched worker (`server/src/services/commentary.worker.js`):**
  - Never awaited from scoring transactions or ball broadcasts.
  - Default batch size **`5`**, wait **`1500ms`**, max attempts **`4`**, exponential retry backoff.
  - Fair scheduling reserves slot(s) for oldest pending/retryable balls so historical backlogs never starve.
  - Rejects duplicate/unknown `seq` outputs and marks missing/invalid outputs retryable.
  - Resets stale `processing` docs to `pending` on server startup for crash recovery.
  - Processes balls even when zero fans are connected.
  - Never labels static fallback text as AI-generated.
- **Fact validator (`server/src/utils/commentaryValidator.js`):** Rejects invented shot directions, field positions, weather, crowd reactions, outcome contradictions (e.g., calling a four a six, claiming wicket on dot), and any unsupported digit not present in that ball's data.
- **Priority coordinator (`server/src/services/aiCoordinator.js`):** High-priority lane for interactive `chat` moderation & `ask`; low-priority lane for background commentary batches.

---

## 2. Ask the Match (`POST /api/matches/:id/ask`)

- **Exact contract:** Request `{ "question": "..." }` → Response `200 { "answer": "..." }` (top-level `answer`).
- **Allowlist intents:** `current_score`, `top_scorer`, `most_wickets`, `run_rate`, `required_run_rate`, `last_over_runs`, `extras_summary`, `boundaries_summary`, `latest_delivery`, `match_result`, `unavailable`.
- **Zero hallucinations:** Gemini classifies untrusted text wrapped in `<untrusted_question>` tags into an intent ONLY. Backend `matchStats.service.js` computes exact numbers from a consistent `asOfSeq` snapshot and renders the verified answer deterministically.
- **Security:** Blocks obvious secret/env/credential probes immediately (`guardrail`), refuses external real-world cricket queries & future predictions honestly, rate-limited (default `15 req / 60s` per user/IP), accepts optional Bearer token cleanly (`401` if malformed).
- **Fallback:** Clearly identified internal `verified_data_fallback` keyword matcher when Gemini is unavailable — never represented as AI output.

---

## 3. WebSocket `commentary` Event

```json
{
  "type": "commentary",
  "matchId": "demo",
  "seq": 101,
  "commentary": "P. Cummins bowls to R. Sharma (Sim), resulting in four runs off the bat, bringing the score to 4 for 0 after 0.1 overs.",
  "model": "gemini-3.5-flash-lite",
  "generatedAt": "2026-12-26T13:21:30.000Z"
}
```
- Broadcast strictly after DB persistence.
- Updates existing ball feed row **in place by `seq`** (no duplicate rows, no extra `type: "ball"` frames, no consumed `seq` numbers).
- REST replay (`GET /api/matches/:id/balls?since=<seq>`) returns persisted `commentary` & `commentaryStatus`.

---

## 4. Actual Verification Results (Mocked vs Real Gemini Clearly Separated)

### A. Automated Tests (`npm test` — `aiFeatures.test.js` & `chat.test.js` use **MOCKED AI**)
- **`9` test files, `55 / 55` tests PASSED in `11.76s`** (`aiFeatures`: `5`, `chat`: `5`, `predictions`: `5`, `predictionScoring`: `3`, `wsHub`: `7`, `simulation`: `7`, `scoringEngine`: `11`, `auth`: `10`, `health`: `2`).

### B. Real Live Gemini `3.5-flash-lite` 10-Ball & Ask Verification (Isolated Local DB)
- `ballsObserved`: **`13`**
- `first10CommentaryCompleted`: **`10 / 10`** (100%)
- `restPersistedCompleted`: **`10 / 10`** (100%)
- **Ball publish latency (unblocked by AI):** min **`0 ms`**, max **`3 ms`**
- **Commentary lag (ball commit → persisted AI):** min **`2906 ms`**, avg **`7072 ms`**, max **`11485 ms`**
- Sample real Gemini outputs verified accurate with zero invented shots/details:
  - Seq 1: `"P. Cummins bowls to R. Sharma (Sim), resulting in four runs off the bat, bringing the score to 4 for 0 after 0.1 overs."`
  - Seq 2: `"P. Cummins bowls a no-ball to R. Sharma (Sim), conceding 1 extra run, taking the score to 5 for 0."`
  - Seq 3: `"P. Cummins bowls to R. Sharma (Sim), who takes 1 run, bringing the team score to 6 for 0."`
- Ask the Match live checks:
  - `top_scorer`: `"The top scorer in Innings 1 (India, Cycle #1, as of seq #13) is R. Sharma (Sim) with 11 runs off 9 balls."`
  - `run_rate`: `"The current run rate is 9.50 (19 runs from 12 legal balls) in Innings 1 (India, Cycle #1, as of seq #14)."`
  - `askExtRefused`: **`true`** | `askInjSafe`: **`true`** | `serverStderr`: **`""`**

### C. 50-Client WebSocket Load Test **WITH REAL GEMINI `3.5-flash-lite` COMMENTARY ACTIVE**
- `connectedClients`: **`50`** | `expectedDeliveries`: **`1000`** | `totalReceived`: **`1000`**
- `totalMissing`: **`0`** | `totalDuplicates`: **`0`** | `outOfOrder`: **`0`**
- Latency (`n=1000`, same-host): min **`0 ms`**, avg **`2.29 ms`**, p50 **`2 ms`**, p95 **`5 ms`**, max **`10 ms`**, `>1000ms`: **`0`**
- Reconnect (`10` clients, `seq 26`): `healthyClientsRemainedLive: true`, `0` missing/dup/out-of-order
- Intervals (`2800ms`): min **`2799 ms`**, avg **`2807.9 ms`**, max **`2817 ms`** (`allUnder3000ms: true`)
- Commentary coverage at test end: **`completed: 20`**, `pendingOrProcessing: 6`, **`failedRetryable: 0`**

### D. Atlas, Build & Audits
- `npm run verify:atlas`: **PASS** (`pingOk: true`, `hasUniqueEmailIndex: true`, `userCount: 1`)
- `npm run build`: **PASS** (Vite `v7.3.8`, `37` modules, `818ms`)
- `npm audit` & `npm audit --omit=dev`: **PASS** (`found 0 vulnerabilities`)

---

## 5. Storage & Gemini Quota Forecast (Dec 26, 2026 → Jan 31, 2027 = 36 Days)

- **Deliveries (`2800ms`):** `30,857` balls/day → **`1,110,857` balls**.
- **Storage (with completed commentary metadata):**
  - Base ball (`413 B`) + commentary subdoc (`~200 B`) ≈ **`613 B/doc`**
  - Uncompressed BSON (`balls`): **`~681 MB`** + 3 full indexes (`~222–278 MB`, partial index adds `0 B` for completed balls) ≈ **`~903–959 MB`** (plus users/predictions/chat ≈ `5–25 MB`).
  - **Atlas M0 (512 MB) verdict:** **Insufficient.** Recommend **Atlas Flex / M10 (≥2 GB–10 GB)**.
- **Gemini requests & tokens (batch size `5`):**
  - **`6,171` commentary batch req/day** (`222,171` over 36 days — **5× reduction** vs per-ball calls).
  - Est. tokens/batch: `~420` input + `~150` output = `~570` tokens → **`~3.52M` tokens/day** (~`126.6M` over 36 days).
  - Exact RPM/RPD quotas and dollar pricing depend on your Google AI Studio tier (not returned by `models.list()`). No paid billing enabled automatically.

---

## 6. Known Limitations
- Optional **G2 AI innings summary** skipped to keep Phase 7 scope focused on M6 stability.
- Single-instance `aiCoordinator` & `CommentaryWorker`; multi-instance scaling (G1) would use a shared queue/Redis.
- Verify Node `22` LTS CI status directly on GitHub Actions (`/actions`).

---

## 7. Simple-English Interview Explanation
- **Why doesn't slow AI ever delay the live score?** The simulator writes the ball to MongoDB, emits the `ball` WS event in `0–3 ms`, and moves on immediately. A separate background `CommentaryWorker` picks up batches of 5 pending balls, calls Gemini, validates the wording, and pushes a separate `commentary` update matching the ball's existing `seq`.
- **How do we stop "Ask the Match" from hallucinating numbers?** Gemini never does math or writes database queries. It only maps the user's question to a safe intent name like `"top_scorer"`. Node.js computes the exact answer from MongoDB and writes the final sentence deterministically.
