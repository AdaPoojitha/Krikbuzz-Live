# AI Usage Log

This log honestly records AI assistance used while building Krikbuzz Live.

| Date | Phase | Tool / Assistant | What AI Assisted With | Human Review & Verification Needed |
| --- | --- | --- | --- | --- |
| 2026-12-26 | Phase 1 | Antigravity (coding assistant) | Environment inspection script, monorepo scaffold (`client`, `server`, `tests`, `docs`), `.gitignore`, `.env.example`, Zod env validation, `GET /api/health` endpoint, Vite dev proxy config, root scripts, initial documentation & deployment plan, and automated Vitest + Supertest health test. | Review directory layout, verify package versions, review env validation rules, understand `app.js` vs `index.js` split, and verify test/build outputs before approving Phase 2. |
| 2026-12-26 | Phase 1.1 | Antigravity (coding assistant) | Dependency security upgrades (`zod` v4, `vitest` v4, deduplicated `vite` v7), Zod v4 `z.email()` migration in `env.js`, Node `22.x` LTS `.nvmrc` and `engines` config, regression test script, `.gitignore` and secret scan verification, docs updates, `PHASE_01_1_REPORT.md`, and initial Git commit/push workflow. | Verify GitHub commit on `main`, confirm `npm audit` outputs, and review Node `22` LTS compatibility notes before starting Phase 2. |
| 2026-12-26 | Phase 2 | Antigravity (coding assistant) | Mongoose connection manager, `User` model, Zod v4 auth schemas, `bcryptjs` + `HS256` JWT utils, auth service/controller/routes, `authenticate` & `requireRole` middleware, rate limiter, idempotent `seedAdmin` / `seedTestFan` / `verifyAtlas` scripts, React `AuthContext` + `AuthPanel`, isolated `mongodb-memory-server` test suite (reusing local MongoDB 8.0 binary), GitHub Actions Node 22 CI, docs updates, and `PHASE_02_REPORT.md`. | Configure local `.env` with MongoDB Atlas URI and `JWT_SECRET`, run `npm run verify:atlas`, review auth security design, and verify pushed commit on `main`. |
| 2026-12-26 | Phase 3 | Antigravity (coding assistant) | `Match`/`Ball` Mongoose models, pure deterministic T20 scoring engine, seeded PRNG, transactional `simulation.service.js` with `withMatchLock` mutex, post-commit `matchEventBus`, chained `setTimeout` `MatchSimulator` (`3000ms`), `GET /api/matches`, streaming `GET /api/matches/:id/balls?since=<seq>`, admin-only `POST /api/matches/:id/simulate`, polling `LiveScoreboard.jsx`, unit + `MongoMemoryReplSet` test suites (30 tests), live 20-ball interval & restart check, storage capacity calculations, docs, and `PHASE_03_REPORT.md`. | Review simplified cricket rules, storage capacity upgrade guidance for Atlas M0 vs 36-day retention, and pushed commit on `main`. |

## Honesty Notes
- No fabricated metrics, benchmark numbers, or unverified test results are logged.
- Actual command outputs and tested package versions are recorded in `docs/PHASE_01_REPORT.md`.
- Future phases will log Gemini API usage separately from coding-assistant usage.
