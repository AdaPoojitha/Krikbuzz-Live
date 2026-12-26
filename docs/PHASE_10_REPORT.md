# Phase 10 Report: Zero-Budget Azure Production Deployment

**Date:** 2026-12-26  
**Public HTTPS URL:** **https://krikbuzz-live.austriaeast.cloudapp.azure.com**  
**Public WSS URL:** **`wss://krikbuzz-live.austriaeast.cloudapp.azure.com/ws`**  
**Deployed Commit:** `d56d841` (`main`)  
**Personal Expenditure:** **INR 0** *(Azure for Students `$100` credit only; no paid billing or extra resources enabled)*

---

## 1. Deployed Architecture (`krikbuzz-vm`, Austria East)

- **VM:** `Standard_B2als_v2` (2 vCPUs `AMD EPYC 7763`, `3.8 GiB` RAM + `2.0 GiB` persistent swapfile, `30 GiB` Standard SSD, Ubuntu `24.04.5 LTS`)
- **Reverse Proxy:** **Caddy** (`80/tcp`, `443/tcp`) with automatic **Let's Encrypt TLS** (`CN=YE1`, valid **`Dec 26 2026 → Mar 26 2027`**), HTTP→HTTPS redirect, HSTS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, native WebSocket upgrades (`flush_interval -1`).
- **Application:** **`krikbuzz-live.service`** (`systemd`, `Restart=always`, `RestartSec=5`, `NoNewPrivileges=true`, `PrivateTmp=true`, `Node.js v22.24.0`, `--max-old-space-size=768`, serving `client/dist` + `/api/*` + `/ws` same-origin on port `5000`, single production simulator at `2800ms`).
- **Database:** **MongoDB `8.0.40`** authenticated single-node replica set (`rs0`) bound strictly to `127.0.0.1:27017` (`keyFile` + `authorization: enabled`, WiredTiger cache capped at `0.75 GiB`, least-privilege `krikbuzz_app` user scoped to `krikbuzz_live` only).
- **Local AI:** **Ollama `0.40.26`** **stopped and disabled** (`inactive`) to preserve RAM and burst CPU credits after real `qwen2.5:0.5b` benchmarking failed accuracy/CPU-credit gates.
- **Cloud AI:** **Gemini (`gemini-3.5-flash-lite`)** configured for commentary (`mode=full`, `batchSize=5`, `waitMs=13000`, `429` cooldown backoff), chat moderation (fail-closed `503`), and Ask the Match (`verified_data_fallback` on outage). **Zero fake/static commentary is labeled as AI-generated.**
- **Firewall:** Azure NSG allows inbound `22` (SSH key-only), `80`, and `443` only; UFW enforces `default deny incoming` (`22/tcp` rate-limited, `80/tcp`, `443/tcp`).

---

## 2. Live Public Production Verification Results

Executed from outside Azure directly against **`https://krikbuzz-live.austriaeast.cloudapp.azure.com`**:

| Check | Status | Actual Verified Result |
| --- | --- | --- |
| **TLS Certificate** | **PASS** | `Let's Encrypt CN=YE1`, valid `Dec 26 2026 → Mar 26 2027` |
| **`GET /`** (SPA + Security Headers) | **PASS** | `200`, `id="root"`, `HSTS`, `nosniff`, `X-Frame-Options: DENY` |
| **`GET /api/health`** | **PASS** | `200`, exact `{"status":"ok"}` |
| **Restart Persistence** | **PASS** | `BEFORE_RESTART_SEQ=414` → `AFTER_RESTART_SEQ=414` → live `430+` (`cycleId: demo-c2`) |
| **`GET /api/matches` & `/balls?since=`** | **PASS** | `demo` live (`74/1`, `6.4 ov`), strictly increasing `seq` (`commentaryStatuses: { pending: 5 }` while Gemini `500 RPD` resets) |
| **`POST /api/auth/signup` & `/login`** | **PASS** | `201` (`role: "fan"`, no `passwordHash`) & `200` (`token` returned) |
| **`POST /api/matches/demo/predictions`** | **PASS** | Unauth `401`, valid submit `201`, duplicate submit `409` (`eligibleOver: 11`) |
| **`GET /api/matches/demo/leaderboard`** | **PASS** | `200`, valid array |
| **`POST /api/matches/demo/chat`** | **PASS (honest fail-closed)** | Unauth `401`, prefilter abuse (`fuck you loser`) `422`, Gemini-dependent calls `503` *(fail-closed while daily `500 RPD` quota resets)* |
| **`POST /api/matches/demo/ask`** | **PASS** | `200`, exact keys `["answer"]`, verified grounded answer (`"M. Marsh (Sim) with 41 runs off 22 balls"`, as of `seq #431`) |
| **`POST /api/matches/demo/simulate` RBAC** | **PASS** | Unauth `401`, fan `403` |
| **Public `WSS /ws?matchId=demo&since=`** | **PASS** | Replayed & live `seqs: [428, 429, 430, 431, 432]`, strictly increasing |
| **50-client WSS Load + 10-client Reconnect** | **PASS** | **`600 / 600`** deliveries received, **`0` missing**, **`0` duplicates**, **`0` out-of-order**. Observed inter-ball interval: min `2,616 ms`, avg `2,776 ms`, max `2,901 ms` |
| **50-client Parallel Live WSS Spread** | **PASS** | **`250 / 250`** live deliveries (India → Austria East): min **`15 ms`**, avg **`18 ms`**, max **`26 ms`** *(client-to-client spread, avoids remote clock-skew claims)* |
| **Internal Ports Public Scan (`5000`, `27017`, `11434`)** | **PASS** | All `FILTERED_OR_CLOSED` |
| **Live Browser UI (isolated headless Chrome)** | **PASS** | Desktop `1440×900` (`scrollWidth: 1425`) & Mobile `390×844` (`scrollWidth: 390`), **0 overflow**, **0 console errors**, **0 page errors** |

### Live VM Resource Usage (Steady State, Ollama Disabled)
- **RAM:** **`3.0 GiB` available** / `3.8 GiB` total (`krikbuzz-live` peaked at **`76.5 MB`**, `0 B` swap!)
- **CPU load average:** **`0.32, 0.19, 0.22`** (well under `Standard_B2als_v2`'s `30%` baseline per vCPU)
- **Disk:** `9.2 GiB` used / **`19 GiB` available** (`33%` of `29 GiB` rootfs)

---

## 3. Why Ollama (`qwen2.5:0.5b`) Was Disabled (Empirical Findings)

Tested thoroughly on `krikbuzz-vm` (`Standard_B2als_v2`, `30%` baseline CPU per vCPU):
- **5-ball full commentary:** `11.2–14.5s/batch` (`~80–100%` CPU duty cycle, `loadAvg: 1.52`), hallucinated `"takes the wicket with a wide delivery"` on legal 1/3-run balls and `"double (2 runs)"` on 1-run balls.
- **5-ball constrained freeform `lead`:** `4.1s/batch`, `0/21` valid (emitted `"fast"` for every ball).
- **5-ball few-shot / `enum`:** `5.9–6.3s/batch` (`~42–45%` CPU > `30%` base), shifted responses off-by-1 across balls.
- **1-ball freeform / 15-choice `enum`:** Freeform emitted 1-word junk (`"breezy"`, `"cricket"`); `enum` ignored the event (`"Crisp timing finds space"` on 5/5 events at `~36%` CPU > `30%` base).

**Hardening kept in repo (`d56d841`, `62/62` tests passing):** reverse `wide`/`no-ball`/`wicket` guards and exact dot/single/double/triple outcome-word guards in [commentaryValidator.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/utils/commentaryValidator.js), plus `commentary.source` provenance (`ai_generated` vs `ai_constrained`) in [Ball.js](file:///c:/Users/adapo/Krikbuzz-Live/server/src/models/Ball.js).

---

## 4. Honest Azure Credit Forecast Through January 31, 2027 (36 Days)

*(Approximate Austria East pay-as-you-go retail rates; check **Azure Portal → Cost Management** for exact live deduction!)*

| Item | Est. Monthly Rate | Est. 36 Days (Dec 26 → Jan 31) |
| --- | --- | --- |
| `Standard_B2als_v2` Linux VM (2 vCPU, 4 GiB) | `~$27.74 / mo` (`~$0.038/hr`) | `~$32.83` |
| Standard SSD E4 OS Disk (`30/32 GiB` LRS) | `~$2.40 / mo` | `~$2.84` |
| Public IP / DNS label / light egress | `~$0–$3 / mo` | `~$0–$3.50` |
| **Total Est. Credit Burn** | **`~$30.14–$33.14 / mo`** | **`~$35.67–$39.17`** |
| **Remaining from `$100` Student Credit** | — | **`~$60.83–$64.33` headroom** |

**Storage growth:** ~`1.11M` balls over 36 days (`~0.9–1.0 GB` uncompressed + indexes) vs **`19 GiB` free disk** — **ample capacity** without deleting historical balls!

---

## 5. Free Cloud LLM Provider Quota Research (No Implementation Yet)

| Provider | Free Quota Findings *(verify live in provider console before adopting)* | Fit for `30,857` balls/day (`6,171` req/day @ 5/batch)? |
| --- | --- | --- |
| **Gemini (`gemini-3.5-flash-lite`)** | **`500 RPD`** verified directly via API `429` response | **No** (`12.3×` over `500 RPD` even with 5-ball batches) |
| **OpenRouter `:free`** | `20 RPM`, **`50 RPD`** unfunded (`1,000 RPD` after `$10` lifetime purchase) | **No** (50–1,000 RPD < `6,171` RPD) |
| **Cerebras** | 30-day `$5` promotional trial (**not perpetually free**); `~5 RPM`, `1M TPD` | Trial only, **not** sustainable permanently at INR 0 |
| **Groq** | Older Llama `14,400 RPD` rotated toward newer free models capped around **`100 RPD` / `200K TPD`** (`10 RPM`) | **Verify live console** — `100 RPD` is insufficient for 24/7 per-ball commentary |

---

## 6. Operational Commands (SSH as `azureuser@krikbuzz-vm`)

```bash
# Service health & logs
sudo systemctl status mongod krikbuzz-live caddy
sudo journalctl -u krikbuzz-live -f
sudo journalctl -u caddy -n 50 --no-pager

# Safe restart (preserves demo sequence & DB state)
sudo systemctl restart krikbuzz-live

# Update app from GitHub main
cd /opt/krikbuzz-live && git pull origin main && MONGOMS_DISABLE_POSTINSTALL=1 npm ci --no-audit --no-fund && npm run build && sudo systemctl restart krikbuzz-live

# Resource check
free -h && df -h / && uptime
```

---

## 7. Remaining Limitations
1. **Gemini Free Tier (`500 RPD`):** Daily quota resets every 24h UTC; while exhausted, new ball commentary stays honestly `pending`/`failed` (retryable via `429` cooldown), chat moderation fails closed with `503` (local prefilter still returns `422` for known slurs), and Ask the Match serves grounded `verified_data_fallback` answers.
2. **Optional features pending:** G1 (Redis pub/sub scaling), G2 (AI innings summary), push notifications, offline PWA, and voice Ask.
3. **Human checks recommended:** Set an Azure Cost Management budget alert at `50%` / `75%` / `90%` of `$100` credit, and optionally restrict the Azure NSG SSH rule (`22/tcp`) to your personal IP if static.
4. **MongoDB backups:** Single-node replica set resides on the VM's OS disk — schedule periodic `mongodump` exports before making destructive changes.
