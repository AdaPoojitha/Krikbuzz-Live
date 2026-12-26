# Phase 9.2 Report: Hybrid AI Provider Preparation for Zero-Budget Deployment

**Date:** 2026-12-26  
**Repository:** `https://github.com/AdaPoojitha/Krikbuzz-Live.git`  
**Previous Verified Commit:** `2bb8665`  
**Budget Constraint:** Strictly **INR 0** (no Ollama installed, no model downloaded, no cloud deployment, no paid billing)

---

## 1. Summary

Implemented a clean, dependency-free hybrid AI provider adapter supporting **Gemini** and **Ollama** independently per feature:

- **`COMMENTARY_PROVIDER=ollama`** — high-volume batched ball commentary (`~30,857` balls/day) routed to local/self-hosted Ollama without consuming Gemini's `500 RPD` free-tier limit.
- **`MODERATION_PROVIDER=gemini`** — low-volume, high-accuracy fan chat moderation (incl. Romanized Hindi/Telugu) stays on Gemini Free Tier (`500 RPD`).
- **`ASK_PROVIDER=gemini`** — low-volume grounded Q&A intent classification stays on Gemini Free Tier (`500 RPD`).

*(Runtime Zod defaults in [env.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/config/env.js) remain `'gemini'` so existing local dev setups without Ollama continue running cleanly; [.env.example](file:///c:/Users/adapo/Krikbuzz-Live/.env.example) configures the recommended zero-budget split `COMMENTARY_PROVIDER=ollama`, `MODERATION_PROVIDER=gemini`, `ASK_PROVIDER=gemini`.)*

---

## 2. Files Added & Updated

| File | Purpose |
| --- | --- |
| [ollama.service.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/services/ollama.service.js) | Native Node 22 `fetch` client for `POST <OLLAMA_BASE_URL>/api/chat` (`stream: false`, JSON schema `format`, `num_ctx`, `num_predict`, `AbortController` timeout, `tokensPerSec` usage metrics, `RATE_LIMITED` / `AI_TIMEOUT` / `AI_UNAVAILABLE` / `AI_INVALID_RESPONSE` error handling, zero hardcoded fallbacks). |
| [aiProvider.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/services/aiProvider.js) | `createHybridAiProviders()` resolving independent `commentary`, `moderation`, and `ask` providers lazily from env or injected mocks. |
| [gemini.service.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/services/gemini.service.js) | Added `provider: 'gemini'` label; all existing Gemini functionality and `429` cooldown behavior preserved verbatim. |
| [commentary.worker.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/services/commentary.worker.js) | Accepts `aiService` (with backward-compatible `geminiService` alias); tags persisted Ollama commentary as `ollama:<model>` so provider provenance is unmistakable; reuses existing 5-ball / `13s` batching, `validateCommentaryLine()`, and durable retry/recovery. |
| [env.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/config/env.js) & [.env.example](file:///c:/Users/adapo/Krikbuzz-Live/.env.example) | Added `COMMENTARY_PROVIDER`, `MODERATION_PROVIDER`, `ASK_PROVIDER`, `OLLAMA_ENABLED`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_TIMEOUT_MS`, `OLLAMA_MAX_RETRIES`, `OLLAMA_NUM_CTX`. |
| [app.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/app.js), [index.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/routes/index.js), [match.routes.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/routes/match.routes.js), [server/src/index.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/index.js) | Wired `createHybridAiProviders()` end-to-end while keeping full backward compatibility for existing route/test injections. |
| [benchmark-ollama-vm.mjs](file:///c:/Users/adapo/Krikbuzz-Live/scripts/benchmark-ollama-vm.mjs) & [package.json](file:///c:/Users/adapo/Krikbuzz-Live/package.json) | Added `npm run bench:ollama-vm` bounded benchmark script measuring host RAM/CPU, Ollama tokens/sec & ms/batch, factual validation pass %, commentary backlog/lag, and live WebSocket latency (`min/avg/p50/p95/max`, zero missing/dup/out-of-order). |
| [aiProviders.test.js](file:///c:/Users/adapo/Krikbuzz-Live/tests/aiProviders.test.js) | 4 mocked unit + isolated `MongoMemoryReplSet` integration tests covering Ollama `/api/chat` schema payload, metrics, failure/timeout/429 handling, independent hybrid routing, 5-ball batching + hallucination rejection + retry, `ollama:<model>` tagging, and zero fake commentary when Ollama is down. |

---

## 3. Contract & Integrity Guarantees

- **Mandatory REST & WS contracts untouched:** `GET /api/health`, `/api/auth/*`, `/api/matches`, `/api/matches/:id/balls?since=<seq>`, `WS /ws?matchId=<id>&since=<seq>`, `/predictions`, `/leaderboard`, `/chat`, `/ask`, and `/simulate` unchanged.
- **No fake AI commentary:** If Ollama is unreachable, times out, returns malformed JSON, or fails fact validation, the ball remains `status: 'failed'` / retryable with `commentary.text: null` — hardcoded text is **never** written or labeled as AI-generated.
- **Zero new npm dependencies:** Uses built-in Node.js 22 `fetch` and `AbortController`.

---

## 4. Verification Results

| Check | Status | Actual Output |
| --- | --- | --- |
| **`node --check scripts/benchmark-ollama-vm.mjs`** | **PASS** | Valid ES module syntax |
| **`npm run build`** | **PASS** | Vite `v7.3.8`, `38` modules, `1.89s` (`index.js 280.06 kB`, `83.33 kB` gzip) |
| **`npm test`** *(9 existing files + new `tests/aiProviders.test.js`)* | **PASS** | **`61 / 61`** tests across **`10`** files (`57/57` regression + `4/4` new hybrid provider tests) |
| **`npm audit` & `npm audit --omit=dev`** | **PASS** | `found 0 vulnerabilities` (both checks) |
| **Ollama install / model download** | **NONE** | Per instructions, zero local model downloads executed |
| **Cloud deployment / billing** | **NONE** | Zero purchases, upgrades, or deployments |

---

## 5. Known Limitations & Next Step (VM Benchmark)

1. **Unbenchmarked real local model inference:** Because Ollama is not installed locally in Phase 9.2, all Ollama tests in `tests/aiProviders.test.js` are **mocked**. Real CPU throughput, RAM headroom, and factual validation pass rate for `qwen2.5:0.5b` / `qwen2.5:1.5b` / `llama3.2:1b` must be measured on the target Azure Student Linux VM using:
   ```bash
   BENCH_MONGODB_URI="mongodb://127.0.0.1:27017/krikbuzz_bench?replicaSet=rs0" \
   OLLAMA_MODEL="qwen2.5:0.5b" \
   npm run bench:ollama-vm
   ```
2. **Gemini Free Tier remains `500 RPD`:** Dedicating Gemini only to low-volume Moderation + Ask stretches that quota dramatically, though sustained heavy public fan traffic on chat/ask could still exhaust `500 RPD`.
3. **SSRF caution:** `OLLAMA_BASE_URL` is strictly private server-side environment config (never client-supplied) and port `11434` must remain firewalled to `127.0.0.1`.
4. **No fallback across providers:** If Ollama is down on a VM, commentary pauses cleanly in retryable state rather than silently draining Gemini's `500 RPD` moderation quota.
