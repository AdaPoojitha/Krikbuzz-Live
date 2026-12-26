# Deployment Plan (Through 31 January 2027)

> **Status:** Planning only — **no services purchased or deployed yet**.  
> **Horizon:** 26 December 2026 → 31 January 2027 (**36 days**).

---

## 1. Hosting Architecture (Always-On WebSocket Support)

Because Krikbuzz Live requires:
1. Long-lived native **WebSocket (`/ws`)** connections, and
2. An **always-live background ball simulator** for match `demo` (≥1 ball every 3 seconds),

serverless platforms (such as Vercel Serverless Functions or Netlify Functions) are **not suitable** as the backend host because they cannot hold persistent WebSockets or run continuous timer loops.

### Recommended Architecture: Single-Service Always-On Node.js Container
- **One deployed service** builds `client/` into `client/dist` (`npm run build`) and starts Express (`npm start`).
- Express serves:
  - `/api/*` REST API
  - `/ws` WebSocket upgrade hub (native `ws`)
  - `client/dist` static assets + SPA fallback
- All traffic is **same-origin** over HTTPS/WSS on the platform-assigned `PORT`.

### Hosting Options Comparison (Do Not Purchase Yet)

| Option | Always-On? | WebSockets? | Cold Start / Sleep Risk | Notes |
| --- | --- | --- | --- | --- |
| **Render Web Service (Free)** | No | Yes | **High** — sleeps after ~15 min idle, pausing simulator | Suitable only for low-cost testing; breaks "always-live" requirement during review if asleep |
| **Render Web Service (Starter)** | **Yes** | **Yes** | None | Simple GitHub auto-deploy, single service, predictable flat monthly cost |
| **Railway (Hobby / Usage-based)** | **Yes** | **Yes** | None | Easy single-service deploy with Nixpacks/Dockerfile; watch egress & memory usage |
| **Fly.io (1× shared VM)** | **Yes** | **Yes** | None | Good latency control (e.g., `sin`/`bom` region close to India); slightly more config |

**Recommendation for Round 2 evaluation window (Dec 26 – Jan 31):** Use an always-on single-service instance (e.g., Render Starter or equivalent VM) in a region near India (Singapore/Mumbai) with `NODE_ENV=production` and Node LTS (22.x). Keep the code stateless-ready so Redis pub/sub (G1) can be added later without changing the frontend.

---

## 2. Persistent Storage Plan (MongoDB Atlas)

- **Collections:** `users`, `matches`, `balls`, `predictions`, `chatmessages`
- **Critical Indexes (planned for Phase 2–4):**
  - `users`: unique index on `email`
  - `balls`: unique compound index on `{ matchId: 1, seq: 1 }` (guarantees monotonic replay and idempotent inserts)
  - `predictions`: unique compound index on `{ matchId: 1, userId: 1, innings: 1, over: 1 }` (enforces one prediction per fan per over)
  - `chatmessages`: compound index on `{ matchId: 1, createdAt: -1 }`
- **Atlas Network & Security:**
  - Dedicated least-privilege DB user (read/write only on `krikbuzz_live` database)
  - Strong randomly generated password stored only in hosting env vars (`MONGODB_URI`)
  - Do not commit connection strings to Git

---

## 3. Database Growth Estimate & Mitigation (Dec 26 – Jan 31)

**Assumptions:** Continuous `demo` match simulator producing **1 ball every 3 seconds** (worst-case 24/7 operation for **36 days**):

| Metric | Calculation | Estimate |
| --- | --- | --- |
| Balls / minute | 60 / 3 | 20 balls |
| Balls / hour | 20 × 60 | 1,200 balls |
| Balls / day | 1,200 × 24 | **28,800 balls/day** |
| Balls over 36 days | 28,800 × 36 | **1,036,800 balls** |
| Raw doc + index size (~1.5 KB/ball) | 1,036,800 × 1.5 KB | **~1.55 GB** |

> **Critical Risk:** Unbounded 24/7 simulation exceeds the **MongoDB Atlas M0 free tier (512 MB limit)** within ~12 days!

### Growth Mitigation Plan
1. **Bounded retention / rolling window for `demo`:** Keep full current innings + recent historical balls (e.g., cap stored `demo` balls at the most recent **10,000–25,000 documents**, ≈15–38 MB), pruning older loop cycles via a scheduled cleanup job (or capped archival) while keeping `seq` strictly increasing during a cycle.
2. **If `demo` rolls over & resets:** Document clearly how WebSocket catch-up handles a client whose `since` exceeds or precedes the retained window (send a `snapshot` / reset event or start from earliest available ball).
3. **Chat retention:** TTL or rolling cap (e.g., keep last 500–2,000 chat messages per match or 14-day TTL index on old chat messages).
4. **Predictions retention:** Retain predictions for the active/current match loop; prune expired demo-cycle predictions on rollover to keep storage comfortably under **100 MB** on M0.
5. **Monitoring:** Check Atlas Data Size weekly until Jan 31; upgrade to paid tier only if unbounded history is explicitly required.

---

## 4. LLM Usage Quota Plan (Gemini API, Through 31 January)

**Worst-case naive usage (DO NOT DO):**
- 1 commentary call per ball every 3s × 36 days = **1,036,800 Gemini requests** — would immediately exhaust free-tier RPM/RPD limits and rack up unnecessary paid token cost.

### Quota Control & Resilience Strategy (Phase 5)
1. **Active-viewer gating for commentary:** Generate live AI commentary **only when at least one WebSocket client is connected** (idle match = **0 LLM calls/hour**).
2. **Non-blocking execution + deterministic fallback (M6a):** Ball persistence and WS broadcast happen immediately (<1s). Gemini runs asynchronously after broadcast with a short timeout; if rate-limited (`429`) or offline, fall back to a clean deterministic cricket commentary line built solely from the ball data.
3. **Model & token caps:** Default to `GEMINI_MODEL=gemini-2.5-flash` (configured via env var so we can swap models without code changes). Use compact structured prompts and low `maxOutputTokens` (e.g., ≤60 tokens for 1-line commentary, ≤200 tokens for Ask the Match).
4. **Application-level budget & circuit breaker:**
   - Track daily call count in memory/DB with configurable soft cap (stop calling Gemini automatically after budget hit and use fallback until UTC midnight reset).
   - Rate-limit `POST /api/matches/:id/ask` per user/IP (e.g., 10 requests/minute).
5. **Moderation efficiency (M5):** Run fast local profanity/spam pre-check before calling Gemini moderation; handle Gemini timeouts/errors conservatively without exposing API keys.
6. **Grounding (M6b):** Compute exact scoreboard/batting/bowling totals in Node/MongoDB first; send only compact verified summary JSON to Gemini so token usage stays tiny and hallucinated numbers are prevented.

---

## 5. Production Environment Checklist (For Phase 7)

Required environment variables to set in host dashboard (never in Git):
- `NODE_ENV=production`
- `PORT` (provided by host)
- `MONGODB_URI`
- `JWT_SECRET` (random ≥32-char string)
- `GEMINI_API_KEY`
- `GEMINI_MODEL` (e.g., `gemini-2.5-flash`)
- Optional: `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, `ADMIN_SEED_NAME` (remove or rotate after initial seeding)

Build & start commands for single-service deploy:
- **Install:** `npm ci`
- **Build:** `npm run build`
- **Start:** `npm start`
- **Health check path:** `/api/health` (expects HTTP `200` with `{"status":"ok"}`)
