# Production Readiness & Capacity Plan — Krikbuzz Live

**Date:** 2026-12-26  
**Target Evaluation Horizon:** 26 December 2026 → 31 January 2027 (**36 days**)  
**Status:** Planning & readiness review only — **no services purchased, upgraded, or deployed yet**.

---

## 1. Revised Measured Resource Forecasts

### A. Continuous Simulator & MongoDB Storage (`2800ms` Interval)
- **Deliveries:** `30,857` balls/day → **`1,110,857` balls** over 36 days (full historical replay preserved — **no ball deletion proposed**).
- **Measured `Ball` BSON size:** `413 B` base + `~200 B` completed commentary subdoc ≈ **`~613 B/doc`**.
- **Uncompressed storage (`balls` only):**
  - Data: **`~681 MB`**
  - 3 full indexes (`_id_`, `{matchId, seq}`, `{matchId, cycleId, innings, over}`): **`~222–278 MB`** (partial commentary index adds **`0 B`** for completed balls)
  - Total `balls` uncompressed: **`~903–959 MB`** (+ `users`, `predictions`, `chatmessages` ≈ `5–25 MB`)
- **Atlas M0 verdict (512 MB cap):** **NOT sufficient** for unbounded 36-day 24/7 operation. Recommend **Atlas Flex / M10 (≥2 GB–10 GB)**.

### B. Measured AI Commentary Batch Utilization & Gemini Quota
During the 3-minute sustained test (`64` balls, `0` fans connected, `gemini-3.5-flash-lite`):
- **Theoretical full-5-ball batching:** `6,171` req/day (`222,171` / 36 days).
- **ACTUAL measured batch utilization:** **`1.03` balls/batch** (`60` calls for `62` completed balls, `28` transient failures retried)!
  - **Root cause:** `CommentaryWorker.onBallListener` woke the worker **`400ms`** after each ball while deliveries arrive every **`2800ms`**, firing single-ball batches before 5 could accumulate.
  - **Projected current-setting volume:** **`~29,958` req/day (`~1.08M` req / 36 days)**.
- **Recommended tuning before production deploy:** Increase batch debounce wait (`COMMENTARY_BATCH_WAIT_MS` / wake delay) to `12000–14000ms` so batches average `4–5` balls (`~6,200–7,700` req/day, **~4–5× reduction**!) at the trade-off of `~10–15s` avg commentary lag.
- **Exact free-tier RPM/RPD & billing:** Not exposed via `models.list()`; verify directly in Google AI Studio before running 24/7 through January 31. **Do not guarantee free Gemini operation without verified project quota.**

---

## 2. Deployment Options Comparison

| Option | Always-On WS & Simulator? | Persistent Storage ≥1 GB? | Cold Start / Sleep | Estimated Reliability (Jan 31) | Notes |
| --- | --- | --- | --- | --- | --- |
| **Completely Free Stack** *(Render Free + Atlas M0 512 MB + Gemini Free)* | **No** (Render Free sleeps ~15m idle) | **No** (M0 caps at 512 MB vs ~900+ MB needed) | **High** | **Not viable for uninterrupted 36-day 24/7 SLA** | Free tier works only for short manual demos, NOT guaranteed continuous always-live simulation + full replay through Jan 31 |
| **Low-Cost Reliable Stack** *(Recommended)*: Single always-on Node 22 service (Render Starter / Railway / Fly.io `bom`/`sin`) + MongoDB Atlas Flex / M10 + Verified Gemini Tier | **Yes** | **Yes** (≥2–10 GB) | None | **High** | Same-origin HTTPS/WSS on single `$PORT`, zero CORS, full historical replay preserved, matches current architecture exactly |

---

## 3. Infrastructure & Operational Checklist

- **Runtime:** Node.js `22.x` LTS (verified via `.nvmrc`, `engines.node >=22.12.0`, and **5 consecutive green GitHub Actions Node 22 CI runs**).
- **WebSockets & HTTPS/WSS:** Hosting platform must support HTTP/1.1 `Upgrade: websocket` on `/ws` with TLS termination (same origin as built `client/dist`).
- **RAM / CPU:** 512 MB–1 GB RAM, 1 shared vCPU easily handles 50+ concurrent WS clients (measured max `6ms` local publish latency).
- **Secrets (set in host dashboard, never in Git):** `NODE_ENV=production`, `PORT`, `MONGODB_URI` (targeting `/krikbuzz_live`), `JWT_SECRET` (≥32 random chars), `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `SIMULATOR_INTERVAL_MS=2800`.
- **Health check endpoint:** `GET /api/health` → `200 {"status":"ok"}`.
- **Future scale-out (G1):** Redis pub/sub + distributed lock to run ≥2 Node instances behind a load balancer.

---

## 4. Security Readiness Summary

- **JWT:** `HS256` algorithm allowlist, issuer & expiry checked; DB-loaded trusted role on every protected route.
- **Passwords:** `bcryptjs` with explicit `72`-byte UTF-8 check; `select: false` excludes `passwordHash` everywhere.
- **Abuse controls:** Auth rate limiter, exact rolling `5/10s` chat limiter (counts `422` attempts), `15/60s` Ask limiter, prompt-injection delimiters, Zod output validation, fail-closed `503` moderation.
- **Concurrency:** `withMatchLock` serializes simulator + admin `/simulate` + prediction acceptance; MongoDB transactions + unique indexes protect `Ball.seq`, `User.email`, and `Prediction` uniqueness.
- **Git & secrets:** `0` secret hits across all 8 commits in Git history; `.env` ignored & untracked; `npm audit` and `npm audit --omit=dev` both **`0 vulnerabilities`**.
