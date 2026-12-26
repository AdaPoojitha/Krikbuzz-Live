# Requirements & API Contracts — Krikbuzz Live

Source: Supplied AccioJob Round 2 project brief.  
**Rule:** Do not rename URL paths, HTTP methods, request fields, or required response shapes.

---

## 1. Exact API & WebSocket Contracts

| Method / Protocol | Path | Auth | Request Body / Query | Required Response Shape | Status (Phase 1) |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | — | `200` `{ "status": "ok" }` | **Implemented & Tested** |
| `POST` | `/api/auth/signup` | Public | `{ "email", "password", "name" }` | `{ "token": "...", "user": { ... } }` | Pending (Phase 2) |
| `POST` | `/api/auth/login` | Public | `{ "email", "password" }` | `{ "token": "...", "user": { ... } }` | Pending (Phase 2) |
| `GET` | `/api/matches` | Public / Bearer (confirm in Phase 2) | — | Match list | Pending (Phase 2/3) |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public / Bearer (confirm in Phase 2) | Query: `since=<seq>` | `{ "balls": [...] }` — every ball after `seq`, in order | Pending (Phase 3) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | — | Query: `matchId=<id>&since=<seq>` | JSON messages; every ball has `"type": "ball"` and an increasing integer `"seq"` | Pending (Phase 3) |
| `POST` | `/api/matches/:id/predictions` | Bearer token | `{ "innings", "over", "bucket" }` where `bucket` is `"0-5"`, `"6-10"`, or `"11+"` | Saved prediction | Pending (Phase 4) |
| `GET` | `/api/matches/:id/leaderboard` | Public / Bearer | — | Live leaderboard | Pending (Phase 4) |
| `POST` | `/api/matches/:id/chat` | Bearer token | `{ "text" }` | Saved/broadcast chat message; **HTTP 422** if blocked by AI moderation; rate-limited **5 messages per 10 seconds** | Pending (Phase 5) |
| `POST` | `/api/matches/:id/ask` | Bearer token / Public (decide in Phase 5) | `{ "question" }` | `{ "answer": "..." }` | Pending (Phase 5) |
| `POST` | `/api/matches/:id/simulate` | Bearer token (**admin only**) | — | Simulation trigger / control (enforced server-side) | Pending (Phase 3) |

**Authentication Header:** `Authorization: Bearer <token>`

---

## 2. Mandatory Core Requirements (M1–M7)

- **M1 — Auth and roles:** Sign up and log in; roles `fan` and `admin` enforced on the server.
- **M2 — Live feed:** Every delivery stored with a sequence number (`seq`); scoreboard with runs, wickets, overs (legal balls only), and run rate, correct to the ball.
- **M3 — Realtime:** WebSocket fan-out to every fan of a match within 1 second; a reconnecting client sends its last `seq` and gets every missed ball, in order, before live ones.
- **M4 — Predictions:** Before each over, fans predict the runs bucket (`0-5`, `6-10`, or `11+`) for the next over. Locked when the over starts, one prediction per fan per over, scored after the over (**10** for the right bucket, **3** for the next/adjacent bucket), live leaderboard.
- **M5 — Fan chat:** Realtime chat per match, a rate limit (**5 messages per 10 seconds**), and AI moderation that blocks abuse (**HTTP 422**).
- **M6 — AI:**
  - **(a)** One line of AI commentary for every ball, generated from the ball data only and **never blocking the live feed**.
  - **(b)** "Ask the match" answers questions like "who is the top scorer?" from stored data, never inventing a number, and refusing what the data cannot answer.
- **M7 — Product quality:** Responsive mobile-first UI, loading, empty and error states, keyboard and screen-reader basics.

---

## 3. Continuous Demo Match Requirement

- A ball simulator drives an always-live demo match with id **`demo`**.
- Produces **at least one ball every 3 seconds**, looping forever.

---

## 4. Good-to-Have Requirements (G1–G2)

- **G1:** Scale the WebSocket hub across 2 instances with Redis pub/sub.
- **G2:** An AI innings summary with 3 highlights when an innings ends.

---

## 5. Bonus Requirements

- Push notifications for wickets.
- PWA that works offline for the scorecard.
- Voice "Ask the match".

---

## 6. Architecture Expectations Summary

- Mobile-first web client with live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat, and "Ask the match".
- API (auth, matches, predictions, chat, ask) and WebSocket hub fanning out every ball to every connected fan.
- Persistent storage for users, balls, predictions, and chat (MongoDB Atlas + Mongoose).
- LLM for commentary, Q&A, and moderation (Gemini API).
- Original UI design — do not copy any proprietary cricket website interface.
