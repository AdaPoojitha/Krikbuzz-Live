# Phase 9.1 Report: Zero-Budget Production Optimization

**Date:** 2026-12-26  
**Repository:** `https://github.com/AdaPoojitha/Krikbuzz-Live.git`  
**Previous Verified Commit:** `198dffc`  
**Budget Constraint:** Strictly **INR 0** (no purchases, upgrades, paid Gemini billing, or cloud deployments executed)

---

## 1. Executive Summary

Phase 9.1 fixed the commentary batching scheduler (`400ms` early wake-up → dual-trigger `13000ms` / `5`-ball accumulation window), added accurate `429` (`RATE_LIMITED`) detection and cooldown backoff to eliminate retry storms, bumped `maxOutputTokens` to avoid JSON truncation, and uncovered the **exact real-world Gemini Free Tier daily limit** on `gemini-3.5-flash-lite`:

> **Verified Google AI Studio Free Tier cap:** **`500` requests/day (RPD)** (`generativelanguage.googleapis.com/generate_content_free_tier_requests`, model `gemini-3.5-flash-lite`).

Because the always-live `demo` match generates **`30,857` balls/day** (`2800ms` interval):
- **Old scheduler (`1.03` balls/batch):** `~29,958` requests/day (**`59.9×` over limit**)
- **New scheduler (`5.0` balls/batch):** `6,171` requests/day (**`12.3×` over limit**)
- **10 balls/batch (schema max):** `3,086` requests/day (**`6.2×` over limit**)

**Bottom line:** Even with ideal `5`-ball batching, **Gemini Free Tier alone cannot provide individual ball-by-ball commentary for 24/7 `2.8s` simulation**. True **INR 0** uninterrupted operation requires either (a) a **local CPU LLM** inside an Azure for Students VM (subject to real RAM/CPU benchmarking), or (b) an alternative high-quota/local provider adapter, without ever faking templates as AI commentary.

---

## 2. Commentary Batching Scheduler & Retry Fixes

### Root Causes Fixed
1. **Premature `400ms` wake-up ([commentary.worker.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/services/commentary.worker.js)):** `onBallListener` called `_scheduleSoon(Math.min(waitMs, 400))` on every ball, firing before 5 balls could accumulate (`1.03` balls/batch).
2. **Tight token cap ([commentary.worker.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/services/commentary.worker.js)):** `maxOutputTokens` was `Math.max(120, batch.length * 80)`; raised to `Math.min(2048, Math.max(512, batch.length * 160))` to prevent JSON truncation.
3. **Hidden `429` retry storm ([gemini.service.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/services/gemini.service.js), [commentary.worker.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/services/commentary.worker.js)):**
   - HTTP `429` / `RESOURCE_EXHAUSTED` was previously wrapped as `AI_UNAVAILABLE` (so `aiCoordinator.metrics.rateLimited` stayed `0`) and immediately retried after `250ms`, doubling wasted quota calls (`58` requests for `29` batches!).
   - Now surfaced as `code: 'RATE_LIMITED'` (still HTTP `503` for caller contract safety), skips immediate `250ms` retry, and puts the worker in exponential cooldown (`30s → 60s → 120s → 240s`, capped at `5 min`) via `this.cooldownUntilMs`.
4. **Default accumulation window ([env.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/config/env.js), [.env.example](file:///c:/Users/adapo/Krikbuzz-Live/.env.example)):**
   - `COMMENTARY_BATCH_WAIT_MS` default updated `1500` → **`13000`** (`12–14s` window; range `200..60000`).
   - At `2800ms` spacing, balls 1–5 span `4 × 2800ms = 11.2s`, so `13000ms` reliably gathers a full batch of `5` without starving ball 1.

### New Dual-Trigger Scheduler Behavior
- Tracks `pendingSinceMs` (oldest unbatched ball; **never reset** on subsequent arrivals) and `pendingCountHint`.
- Flushes promptly (`50ms`) as soon as `pendingCountHint >= batchSize (5)`.
- Otherwise flushes when `waitMs (13000ms)` elapses from ball 1.
- After each batch, `_reconcileSchedule()` reconciles against MongoDB:
  - `>= batchSize` eligible → flush in `100ms`
  - `1..batchSize-1` eligible → wait remaining window from oldest eligible ball
  - `0` eligible, future `nextRetryAt` exists → wake precisely at earliest `nextRetryAt` (even with zero new balls)
  - `0` eligible, no deferred retries → idle (zero polling)
- **Durable recovery for Phase 9's 2 retryable failures:** `recoverStaleProcessing()` resets crashed `processing` records to `pending`, and `_reconcileSchedule()` automatically claims eligible `failed` balls (`attempts < maxAttempts`) and combines oldest retries with newest balls to prevent starvation.
- **Zero contract changes:** All REST endpoints, WebSocket `/ws`, `type: "ball"`, and `seq` numbering remain unchanged.
- **Non-secret telemetry added:** `geminiService.getUsage()` (`requests`, `succeeded`, `failed`, `promptTokens`, `outputTokens`, `totalTokens`) and `worker.getBacklogStats()` (`avgBallsPerBatch`, `batchSizeDistribution`, `errorCounts`, `lastError`).

---

## 3. Actual Bounded Real Gemini Test Results

Executed `verify_batched_commentary_phase9_1.mjs` against an isolated `MongoMemoryReplSet` using the real `GEMINI_API_KEY` from `.env` (`75s` live run + `35s` drain window, `0` fans connected, `2800ms` simulator, `batchSize: 5`, `waitMs: 13000`).

*(Note: This run executed immediately before the `RATE_LIMITED` cooldown fix, which is what caught the `429` retry storm!)*

| Metric | Actual Measured Value |
| --- | --- |
| Model | `gemini-3.5-flash-lite` |
| Total balls generated | **`26`** |
| Completed / Pending / Processing / Failed | `0` / `0` / `5` / `21` (**`0%`** due to exhausted daily free-tier quota) |
| Snapshot at `sec: 15` (before retry storm) | **`batchesRun: 1`, `avgBallsPerBatch: 5.0`** |
| Overall `batchesRun` / `avgBallsPerBatch` | `29` / **`3.59`** (`batchSizeDistribution`: `{ 1:4, 2:5, 3:4, 4:2, 5:14 }`) |
| Gemini API requests fired | `58` (`succeeded: 0`, `failed: 57`, `errorCounts: { AI_UNAVAILABLE: 28 }`) |
| Tokens reported | `promptTokens: 0`, `outputTokens: 0`, `totalTokens: 0` (all rejected with `429`) |
| Live ball publish lag (`n=26`) | min `9ms`, avg **`26ms`**, max **`57ms`** *(completely unblocked!)* |
| Commentary lag | `0` samples (no successful completions under `429`) |
| Projected requests/day at `3.59` balls/batch | `8,595` req/day (`309,420` / 36 days) |
| Projected requests/day at clean `5.0` balls/batch | **`6,171`** req/day (`222,171` / 36 days) |

### Exact Sanitized Quota Diagnostic (1 Request, 0 Retries)
```text
HTTP 429 RESOURCE_EXHAUSTED
Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests
limit: 500
model: gemini-3.5-flash-lite
description: Generate content requests per day limit exceeded on Free Tier.
Please retry in 17h25m4.25337208s.
```
*(No real API key printed or stored.)*

---

## 4. Zero-Cost Local LLM Feasibility Assessment (Assessment Only — No Downloads)

| Candidate (via Ollama / `llama.cpp`) | Quantization | Est. Disk Size | Est. RAM (incl. 4K ctx) | Recommended System RAM | JSON Structured Output |
| --- | --- | --- | --- | --- | --- |
| **`qwen2.5:0.5b`** | Q4_K_M | ~398 MB | ~1.0–1.5 GB | **4 GB+** | Native `format: "json"` / JSON schema grammar |
| **`qwen2.5:1.5b`** | Q4_K_M | ~986 MB | ~2.0–2.5 GB | **4–8 GB** | Native `format: "json"` / JSON schema grammar |
| **`llama3.2:1b`** | Q4 / Q8_0 | ~1.3 GB | ~2.5 GB | **4–8 GB** | Native `format: "json"` / JSON schema grammar |

### Feasibility Trade-Offs
- **Pros:** **Zero external API quota limits**, **INR 0 incremental cost** inside a suitably sized VM, works offline/air-gapped, keeps all player data private, and supports JSON schema-constrained generation (`Ollama` `/api/chat` with `format: <schema>` or `llama.cpp` GBNF grammar).
- **Risks / Constraints:**
  - **RAM bottleneck:** On a free-tier **`B1s` (1 GB RAM)** or **`B2ats_v2` (1 GB RAM)** VM, running OS + Node.js + MongoDB + Ollama **will OOM**. A **`B2s` (2 vCPU, 4 GB RAM)** is the minimum realistic size (requires using ~$30/mo of the $100 Azure for Students credit).
  - **CPU throughput:** Tiny `0.5B–1.5B` models on 2 burstable vCPUs may hit **CPU credit exhaustion** under continuous 24/7 generation (`~30,857` balls/day). Throughput for 5-ball batches (100–250 output tokens) **must be benchmarked** before committing.
  - **Grounding & moderation accuracy:** Smaller models (`0.5B–1.5B`) are far weaker at **Hindi/Telugu Romanized abuse moderation** and **strict anti-hallucination constraints** than Gemini 3.5 Flash-Lite. Our existing deterministic `validateCommentaryLine()` + local abuse prefilter remain essential guardrails.
- **Recommended architecture seam (future phase, not built yet):** Add a pluggable `LLM_PROVIDER=gemini|ollama` adapter in `server/src/services/` so `moderation`, `ask`, and `commentary` can route independently (e.g., Gemini Free `500 RPD` reserved for **low-volume high-stakes Chat Moderation + Ask the Match**, while local Ollama/llama.cpp handles **high-volume Commentary batches**).

---

## 5. Student-Credit Azure Linux VM Architecture Plan (Not Deployed Yet)

```text
Internet (HTTPS / WSS :443)
        │
        ▼
┌──────────────────────────────────────────────────────────┐
│  Azure Linux VM (Ubuntu 24.04 LTS, single host)          │
│                                                          │
│  ┌────────────────────────────────────────────────────┐  │
│  │ Caddy / Nginx (TLS via Let's Encrypt, WS Upgrade)  │  │
│  │   → proxies / , /api , /ws → 127.0.0.1:5000        │  │
│  └──────────────────────────┬─────────────────────────┘  │
│                             ▼                            │
│  ┌────────────────────────────────────────────────────┐  │
│  │ Node.js 22 LTS (systemd service: krikbuzz-live)    │  │
│  │ Express API + client/dist + ws Hub + Simulator     │  │
│  │ + CommentaryWorker (5 balls / 13s)                 │  │
│  └──────────────────────────┬─────────────────────────┘  │
│                             │ 127.0.0.1 only (firewalled)│
│                             ▼                            │
│  ┌────────────────────────────────────────────────────┐  │
│  │ MongoDB 8.x single-node Replica Set (rs0)          │  │
│  │ bindIp: 127.0.0.1 | auth + keyFile enabled         │  │
│  │ Data dir mounted on Persistent Managed Disk        │  │
│  │ (≥64 GB; ~0.9–1.0 GB needed through Jan 31)        │  │
│  └────────────────────────────────────────────────────┘  │
│                                                          │
│  [Optional Future] Ollama (127.0.0.1:11434, B2s+ only)   │
└──────────────────────────────────────────────────────────┘
```

### Azure for Students (`$100` USD / 12 Months, INR 0 Out-of-Pocket) SKU Comparison
*(Approximate pay-as-you-go East US estimates for 730 hrs/mo; always confirm exact student free-tier eligibility in **Azure Education Hub → Free Services** and Azure Pricing Calculator before provisioning!)*

| Option | Specs | Est. Monthly Credit Burn | Fits 36 Days (Jan 31) on `$100` Credit? | Verdict |
| --- | --- | --- | --- | --- |
| **`B1s`** *(750 hrs/mo free eligible)* | 1 vCPU, 1 GB RAM | ~$0 compute *(if eligible)* + disk | Yes | **Tight RAM** for Node + MongoDB + OS (add 2 GB swap; **no local LLM**) |
| **`B2ats_v2`** *(check free hub)* | 2 vCPU, 1 GB RAM | ~$6.86 compute + disk | Yes | Same 1 GB RAM constraint; **no local LLM** |
| **`B2s`** *(recommended if running local LLM)* | 2 vCPU, 4 GB RAM | ~$30.37 compute + ~$9.29 (P6 64 GB SSD) ≈ **~$39.66/mo** | **Yes (~2.5 mo on `$100` credit)** | Best balance for **Node 22 + private MongoDB RS + experimental 0.5B–1.5B Ollama** |

### Security & Operations Checklist (Before Any Future Deploy)
- **NSG firewall:** Allow inbound **only** `80/tcp`, `443/tcp`, and SSH `22/tcp` (restricted to your IP). **Never** expose `27017` (MongoDB), `5000` (Node), or `11434` (Ollama).
- **MongoDB Replica Set (required for transactions):** Configure `/etc/mongod.conf` with `bindIp: 127.0.0.1`, `replication.replSetName: rs0`, `security.authorization: enabled`, and a generated `keyFile`; mount `/var/lib/mongodb` on the persistent managed disk.
- **Swap & OOM protection:** Add a 2 GB swapfile (especially on 1 GB VMs) and cap Node heap (`--max-old-space-size=512` on B1s or `1024` on B2s).
- **Secrets:** Store `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, `COMMENTARY_BATCH_WAIT_MS=13000` in a `chmod 600` systemd `EnvironmentFile`.
- **Cost guardrails:** Set Azure Cost Management alerts at 50%, 75%, and 90% of `$100` credit and verify disk tier matches free/credit budget.

---

## 6. Verification Results

| Check | Status | Actual Output |
| --- | --- | --- |
| **`npm test`** *(incl. 2 new dual-trigger batching & `RATE_LIMITED` cooldown tests)* | **PASS** | **`57 / 57`** tests across **`9`** files (`13.92s`) |
| **`npm run build`** | **PASS** | Vite `v7.3.8`, `38` modules, `834ms` (`index.js 280.06 kB`, `83.33 kB` gzip) |
| **`npm audit` & `npm audit --omit=dev`** | **PASS** | `found 0 vulnerabilities` (both checks) |
| **Bounded real Gemini test** | **MEASURED** | `5.0` balls/batch at `sec: 15`, `ballPublishLagMs` max `57ms`, discovered exact **`500 RPD`** Free Tier cap |
| **Cloud deployment / purchases / model downloads** | **NONE** | Strictly adhered to INR 0 & Phase 9.1 constraints |
