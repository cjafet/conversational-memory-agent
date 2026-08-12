# Conversational Memory Agent

A conversational agent with persistent, cross-session memory. Two Gemini
tools — `memory_search` and `memory_save` — sit on top of a SQLite store
that does hybrid search: 0.7-weighted vector similarity + 0.3-weighted
BM25 keyword matching (FTS5), merged and re-ranked per query.

## How this maps to Lab 03

| Lab step | Where |
|---|---|
| Step 1: Database layer | `src/db.ts` — `initDb`, `saveMemory`, `searchByVector`, `searchByBm25`, `hybridSearch` |
| Step 2: Embedding pipeline | `src/embeddings.ts` — `getEmbedding()` |
| Step 3: Memory tools | `src/tools.ts` (declarations), `src/executors.ts` (`executeMemoryTool`) |
| Step 4: Conversation agent | `src/agent.ts` — `chat()`, session management |
| Step 5: API | `src/server.ts`, `src/index.ts` — `POST /chat`, `POST /chat/reset`, `GET /health` |
| Step 6: Test | `scripts/test-conversation.ts` (live), `scripts/test-offline.ts` (no keys needed) |

All deliverables from the in-class brief are covered: hybrid-search memory
system, Gemini integration with both tools, session-scoped vs. long-term
memory layering, and a runnable multi-turn cross-session recall demo (see
`WALKTHROUGH.md`).

## Project layout

```
src/
  types.ts       Shared types
  db.ts          SQLite + FTS5 persistence and hybrid search
  embeddings.ts  get_embedding — Ollama or Gemini provider
  tools.ts       Gemini function declarations
  executors.ts   execute_memory_tool dispatcher
  agent.ts       chat() — session management + agent loop
  server.ts      Hono REST API
  index.ts       Entry point
scripts/
  test-offline.ts       20 checks, no network required
  test-conversation.ts  Live Step 6 demo
CLAUDE.md          Context for using Claude Code on this project
WALKTHROUGH.md      Full step-by-step demo script
Dockerfile          Deployment build
railway.json / render.yaml
```

## Prerequisites

- Node.js 20+
- A Google AI (Gemini) API key — free tier at [aistudio.google.com](https://aistudio.google.com)
- **For embeddings, one of:**
  - [Ollama](https://ollama.com) installed and running locally, with `ollama pull all-minilm` done — matches the lab spec exactly, local-only.
  - Nothing extra — set `EMBEDDING_PROVIDER=gemini` to use Gemini's hosted `text-embedding-004` model instead, using the same `GOOGLE_API_KEY`. See "A note on Ollama and deployment" below for why this option exists.

## Setup

```bash
npm install
cp .env.example .env
# edit .env: set GOOGLE_API_KEY (and EMBEDDING_PROVIDER if not using Ollama)
```

## Run it

**Offline checks first** (no keys or Ollama needed):
```bash
npm run test:offline
```

**Live conversation demo** (the lab's Step 6, run directly, no HTTP):
```bash
npm run test:conversation
```

**As a REST API:**
```bash
npm run build && npm start
# or: npm run dev
```

```bash
curl http://localhost:8000/health

curl -X POST http://localhost:8000/chat \
  -H "Content-Type: application/json" \
  -d '{"user_id": "user1", "message": "Hi! I prefer Python over TypeScript.", "session_id": "s1"}'
```

Full walkthrough, including the two-conversation cross-session recall
test and how to verify it at the database level, is in `WALKTHROUGH.md`.

## API

| Method | Path | Body | Returns |
|---|---|---|---|
| `POST` | `/chat` | `{ user_id, message, session_id? }` | `{ response, session_id }` |
| `POST` | `/chat/reset` | `{ session_id }` (or `?session_id=` query param) | `{ status: "cleared" \| "not_found" }` |
| `GET` | `/health` | — | `{ status: "ok" }` |

If `session_id` is omitted from `/chat`, one is generated from `user_id` +
timestamp + a random suffix.

## Design notes

- **Why memory is scoped by `user_id`, not `session_id`**: sessions are
  ephemeral chat threads; memory needs to survive past any one of them.
  `hybridSearch` and `saveMemory` both take `user_id` directly — session
  state (`agent.ts`) is a completely separate concern from long-term
  memory (`db.ts`), matching the lab's "memory layering" learning goal.
- **Why hybrid_search over-fetches before merging**: pulling only `limit`
  results from each of vector and BM25 search, then merging, would bias
  the final ranking toward whichever method happened to return `limit`
  results first. Pulling a larger pool (`max(limit * 4, 20)`) from each
  side before normalizing and merging gives the weighted combination
  something real to rank over.
- **Why validation happens before any embedding call** in
  `executors.ts`: an invalid category or empty query fails immediately,
  without spending a network round-trip (to Ollama or Gemini) on input
  that was never going to succeed.
- **A genuine SDK gotcha worth flagging**: the installed
  `@google/generative-ai` version requires `format: "enum"` alongside
  `enum: [...]` on any enum-typed string schema (`memory_save`'s
  `category` parameter). This isn't mentioned in the lab's own hints and
  will fail to type-check if omitted — worth knowing if you extend the
  tool schemas later.

## A note on Ollama and deployment

The lab's TypeScript hint says to use Ollama locally for embeddings, and
separately asks you to deploy to Railway or Render. Those two requirements
are in tension: Ollama is a separate binary plus a downloaded model, not
something a plain Node/Docker web service on Railway or Render runs by
default.

This project resolves it with a provider switch (`EMBEDDING_PROVIDER`):
use `ollama` for local development, matching the lab exactly, and
`gemini` (Gemini's hosted `text-embedding-004`, same API key you already
have) once you deploy. The `Dockerfile` defaults the deployed environment
to `gemini` for this reason. Both providers return a plain `number[]`, so
`cosineSimilarity` and the rest of `db.ts` don't need to know which one
produced a given vector — though note that Ollama's `all-minilm` and
Gemini's `text-embedding-004` produce vectors of different dimensionality
and are **not** interchangeable for the same stored data; don't switch
providers on a database that already has memories saved under the other
one, or vector search will silently degrade (mismatched-length vectors
are truncated to the shorter length in `cosineSimilarity`, not rejected).

## Deploy

```bash
railway login && railway init && railway up
```
Then in the dashboard: set `GOOGLE_API_KEY`, confirm `EMBEDDING_PROVIDER=gemini`,
and add a persistent volume mounted at `/app/data`. Or use `render.yaml`
via Render's Blueprint flow — same env vars, same volume requirement.
