# Conversational Memory Agent — Claude Code Context

A conversational agent with persistent, cross-session memory. It uses
Gemini function calling with two tools — `memory_search` and
`memory_save` — backed by a SQLite store that supports hybrid search
(vector similarity + BM25 full-text, via FTS5).

Like the research agent project, this is a standalone service, not an
MCP server — Claude Code's role here is as a coding assistant per the
lab's own guidance, not as a tool consumer.

## Project layout

```
src/
  types.ts       Shared types
  db.ts          SQLite + FTS5 layer: initDb, saveMemory, searchByVector,
                 searchByBm25, hybridSearch, cosineSimilarity, minMaxNormalize
  embeddings.ts  get_embedding — Ollama (local) or Gemini (hosted) provider
  tools.ts       Gemini function declarations (memory_search, memory_save)
  executors.ts   execute_memory_tool dispatcher
  agent.ts       chat() — session management + the agent loop
  server.ts      Hono API: POST /chat, POST /chat/reset, GET /health
  index.ts       Entry point (calls initDb, starts the server)
scripts/
  test-offline.ts       DB/logic checks, no Ollama or Gemini required
  test-conversation.ts  Live cross-session recall demo (needs both keys)
```

## How the pieces relate

- `db.ts` is the only file that knows about SQLite/FTS5. `hybridSearch()`
  is the function everything else calls — it merges `searchByVector` and
  `searchByBm25` results, normalizes each score set independently
  (min-max, `range = 1.0` when `max === min` to avoid divide-by-zero),
  and combines them `0.7 * vector + 0.3 * bm25` by default.
- `embeddings.ts` abstracts the embedding provider behind one function,
  `getEmbedding(text)`. Nothing else in the codebase knows or cares
  whether that's Ollama or Gemini underneath.
- `executors.ts`'s `executeMemoryTool` never throws — same pattern as the
  MCP and research-agent projects: validate first (so a bad category or
  empty query fails without even attempting an embedding call), catch
  everything, return an `"Error: ..."` string.
- `agent.ts` owns session state (`Map<session_id, ChatSession>`) and the
  loop: send message → check `functionCalls()` → execute + send results
  back → repeat, up to 10 iterations, matching the spec.

## A note on the SDK schema requirement

`memory_save`'s `category` parameter is an enum, and the installed
`@google/generative-ai` SDK requires `format: "enum"` alongside
`enum: [...]` on any enum-typed string schema — omitting it is a type
error, not just a lint warning. The lab's own hints don't mention this;
it's worth knowing if you add more enum parameters elsewhere.

## Useful things to ask Claude Code to do here

- "Walk through what happens if two different session_ids are used with
  the same user_id at the same time" — useful for understanding why
  `agent.ts` scopes memory by `user_id`, not `session_id`.
- "What would break if hybrid_search's pool size were smaller than the
  final limit?" — a good way to understand why candidates are over-fetched
  (`Math.max(limit * 4, 20)`) before normalizing and merging.
- "Review the Ollama vs. Gemini embedding switch and check both code paths
  produce vectors compatible with the same cosine similarity function" —
  they do (both are plain `number[]`), but it's worth verifying the
  dimensionality mismatch risk if you ever mix providers on old data (see
  README's "Design notes").

## Dev commands

- `npm install`
- `npm run test:offline` — 20 checks, no API keys or Ollama needed
- `npm run dev` — start the API locally with `tsx`
- `npm run test:conversation` — runs the lab's Step 6 conversation demo
  directly (needs `GOOGLE_API_KEY`, plus Ollama running or
  `EMBEDDING_PROVIDER=gemini`)
- `npm run build && npm start` — compiled version
