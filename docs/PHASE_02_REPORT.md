# Phase 2 Report — Database, Authentication & Server-Side Roles (M1)

**Date:** 2026-12-26  
**Repository:** `https://github.com/AdaPoojitha/Krikbuzz-Live.git`  
**Previous Verified Commit:** `2fc85b4`  
**Scope:** Persistent MongoDB/Mongoose setup, `User` model, signup/login APIs, `authenticate` & `requireRole` middleware, idempotent admin/test-fan seed scripts, responsive React auth UI, automated isolated DB tests, and GitHub Actions Node 22 CI.  
*(No ball simulator, WebSocket hub, `/simulate` endpoint, or cricket data models implemented yet.)*

---

## 1. Root Cause of `npm install` Stall & Resolution

- **Observed issue:** `npm install` appeared stuck for >120s with `node_modules/.cache/mongodb-memory-server/mongodb-windows-x86_64-8.3.16.zip.downloading` showing `0` bytes.
- **Root cause verified:**
  - Disk space was healthy (`106.14 GiB` free on `C:`).
  - `https://fastdl.mongodb.org` was reachable (`HTTP 200`).
  - `mongodb-memory-server@12.1.0`'s postinstall silently downloads **`mongodb-windows-x86_64-8.3.16.zip` = 881.7 MB** (no progress bar during npm postinstall).
- **Resolution:**
  - Cleared stale lock/temp files.
  - Installed packages with `MONGOMS_DISABLE_POSTINSTALL='1'` (`changed 69 packages in 11s`).
  - Located existing local MongoDB binary at `C:\Program Files\MongoDB\Server\8.0\bin\mongod.exe` (`8.0.12`).
  - Updated `tests/auth.test.js` to pass `systemBinary` when present locally (still launching a completely isolated ephemeral temp DB — never touching the local service or any production database).
  - Updated `.github/workflows/ci.yml` to cache and use MongoDB `7.0.14` cleanly on Ubuntu runners.

---

## 2. Installed Phase 2 Packages

| Package | Version | Workspace | Purpose |
| --- | --- | --- | --- |
| `mongoose` | `9.13.6` | `server` | MongoDB ODM & connection pooling |
| `bcryptjs` | `3.0.3` | `server` | Pure-JS bcrypt password hashing (zero native build issues on Windows/Node 25) |
| `jsonwebtoken` | `9.0.3` | `server` | Signed `HS256` JWT generation & verification |
| `express-rate-limit` | `8.7.6` | `server` | Auth endpoint brute-force protection |
| `mongodb-memory-server` | `12.1.0` | root (dev) | Isolated ephemeral MongoDB for automated tests only |

---

## 3. MongoDB Connection Verification Status

| Target | Status | Details |
| --- | --- | --- |
| Local `.env` file | **Missing** (`DOTENV_EXISTS: false`) | No credentials requested or pasted in chat |
| Isolated ephemeral MongoDB (`8.0.12` binary via `MongoMemoryServer`) | **PASS** | Real Mongoose CRUD, unique index enforcement, concurrent duplicate race (`11000`), and full Express startup verified |
| **Live MongoDB Atlas Cloud Smoke Test** | **Pending local `.env`** | Script ready at `server/src/scripts/verifyAtlas.js` (`npm run verify:atlas`). Performs read-only `ping` + verifies unique `users.email` index without printing URI or modifying data |
| No silent in-memory fallback | **PASS** | Starting `server/src/index.js` without `MONGODB_URI`/`JWT_SECRET` exits with code `1` naming missing keys |

---

## 4. `User` Data Model (`server/src/models/User.js`)

| Field | Type & Constraints |
| --- | --- |
| `name` | `String`, required, trimmed, 2–80 chars |
| `email` | `String`, required, trimmed, lowercased, **unique index `{ email: 1 }`** |
| `passwordHash` | `String`, required, **`select: false`** (excluded from normal queries & all JSON transforms) |
| `role` | `String`, enum `['fan', 'admin']`, default **`'fan'`** |
| `createdAt` / `updatedAt` | Managed by Mongoose `timestamps: true` |

---

## 5. Exact Auth API Contracts

### `POST /api/auth/signup`
Request:
```json
{ "email": "fan@example.com", "password": "StrongPassword!123", "name": "Aarav Sharma" }
```
Response (`201 Created`):
```json
{
  "token": "<signed-hs256-jwt>",
  "user": { "id": "...", "name": "Aarav Sharma", "email": "fan@example.com", "role": "fan" }
}
```
- Unknown fields (such as `"role": "admin"`) are stripped by Zod — every signup gets `role: "fan"`.
- Duplicate normalized email (including concurrent race conditions) returns **`409 Conflict`**.
- Invalid input or passwords >72 UTF-8 bytes return **`400 Bad Request`**.

### `POST /api/auth/login`
Request:
```json
{ "email": "fan@example.com", "password": "StrongPassword!123" }
```
Response (`200 OK`):
```json
{
  "token": "<signed-hs256-jwt>",
  "user": { "id": "...", "name": "Aarav Sharma", "email": "fan@example.com", "role": "fan" }
}
```
- Unknown email and wrong password both return **`401 Unauthorized`** with the identical generic message `"Invalid email or password"` (plus dummy bcrypt compare to reduce timing leaks).

### `GET /api/auth/me` *(Protected session-restoration endpoint)*
- Requires `Authorization: Bearer <token>`.
- Returns `200 { "user": { "id", "name", "email", "role" } }`, loading trusted role from MongoDB.

### `GET /api/health` *(Unchanged)*
- Returns `200 {"status":"ok"}`.

---

## 6. Test & Verification Results

**Test distinction:** All database tests below ran against an **isolated ephemeral local MongoDB `8.0.12` instance** via `MongoMemoryServer` (NOT mocked Mongoose and NOT production Atlas).

| Verification Check | Result | Status |
| --- | --- | --- |
| `npm test` (`tests/health.test.js` + `tests/auth.test.js`) | `Test Files 2 passed (2)`, `Tests 12 passed (12)` in `4.73s` (zero deprecation warnings after fixing `express-rate-limit` named import) | PASS |
| Covers all 19 required scenarios? | Signup, exact response shape, bcrypt hashing, duplicate `409`, email normalization, invalid/missing/>72-byte inputs, role injection blocked, login `200`, wrong password `401`, unknown email `401`, missing/malformed/wrong-secret/expired JWT `401`, fan `403` / admin `200` on `requireRole`, `passwordHash` excluded, concurrent duplicate race (`[201, 409, 409]`), admin seed idempotency & no fan promotion, test-fan refuses admin email, `GET /api/health` regression | PASS |
| `npm run build` | Vite `v7.3.8`: `31 modules transformed`, built in `619ms` (`index.html 0.46 kB`, CSS `15.08 kB`, JS `236.25 kB`) | PASS |
| `npm audit` | `found 0 vulnerabilities` | PASS |
| `npm audit --omit=dev` | `found 0 vulnerabilities` | PASS |
| Live startup without env vars | Exits `1`, mentions missing `MONGODB_URI` & `JWT_SECRET`, no silent in-memory fallback | PASS |
| End-to-end Vite proxy + Express + isolated MongoDB | `/api/health` `200 {"status":"ok"}`, `/` `200`, proxied `/api/auth/signup` `201` (`role: "fan"`, no `passwordHash`), proxied `/api/auth/me` `200`, zero URI leaks, empty stderr | PASS |
| Live MongoDB Atlas smoke test (`npm run verify:atlas`) | Not yet executed — awaiting local `.env` setup | Pending |

---

## 7. Security Checks & Remaining Limitations

- **Token storage:** JWT stored in `localStorage` (`krikbuzz_auth_token`) because the API contract requires `Authorization: Bearer <token>`. Mitigated via React escaping, no plaintext passwords, server-verified `/api/auth/me` restore, and immediate clear on `401`.
- **Rate limiting:** `express-rate-limit` protects `/api/auth/signup` and `/api/auth/login` (`100` req / `15 min` default; skipped in `NODE_ENV=test`).
- **Node 22 CI:** Added `.github/workflows/ci.yml` running `npm ci`, `npm test`, `npm run build`, and `npm audit --omit=dev` on Node.js `22` LTS.
- **Unresolved items:**
  1. Live MongoDB Atlas smoke test pending local `.env` configuration (`MONGODB_URI` + `JWT_SECRET`).
  2. Live tests locally ran on Node `v25.6.1`; Node `22` LTS runtime verification will execute in GitHub Actions CI upon push.
  3. Notice `tests/auth.test.js` logs a harmless `MongoMemoryServer: Possible version conflict (SystemBinary 8.0.12 vs requested 8.3.16)` info message locally when reusing installed MongoDB 8.0.

---

## 8. Simple-English Interview Summary

- **Why `bcryptjs` + 72-byte check?** Bcrypt ignores bytes after 72 characters; checking `Buffer.byteLength(password, 'utf8') > 72` prevents silent truncation and multi-byte emoji bugs. `bcryptjs` runs pure JS with zero C++ compile failures on Windows.
- **Why strip unknown fields in Zod & query DB in `authenticate`?** If an attacker sends `"role": "admin"` on signup, Zod removes it and the server forces `"fan"`. Even inside a JWT, we only store `sub` (user ID) and always fetch the current trusted `role` from MongoDB on protected requests.
- **How do concurrent duplicate signups stay safe?** Relying on `findOne` alone has a race condition. Our unique `{ email: 1 }` database index ensures MongoDB rejects duplicates with error code `11000`, which our service converts cleanly to HTTP `409`.
- **Why a separate `seedAdmin.js` script?** Never expose a public admin signup route or hardcode admin passwords. Running `npm run seed:admin` explicitly creates the admin once, never overwrites an existing admin's password, and refuses to promote an existing fan account.
