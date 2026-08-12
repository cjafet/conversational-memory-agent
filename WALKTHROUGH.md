# End-to-End Walkthrough

## 1. Install and configure

```bash
npm install
cp .env.example .env
# edit .env: set GOOGLE_API_KEY
```

**Embeddings — pick one:**

- **Ollama (matches the lab spec exactly, local only):**
  ```bash
  ollama pull all-minilm
  ollama serve   # if not already running
  ```
  Leave `EMBEDDING_PROVIDER=ollama` in `.env` (the default).

- **Gemini-hosted (no local process, works when deployed):**
  ```
  EMBEDDING_PROVIDER=gemini
  ```
  in `.env`. Only needs `GOOGLE_API_KEY`, which you've already set.

## 2. Offline checks first

```bash
npm run test:offline
```
20 checks, no network needed: table/trigger creation, FTS5 keyword
isolation (the spec's "only the matching memory is returned" requirement),
hybrid_search's three score fields and sort order, cosine similarity edge
cases, min-max normalization's `max === min` case, the tool dispatcher's
validation-before-embedding ordering, and the API's request validation.

## 3. Live conversation demo (Step 6 from the lab, run directly)

```bash
npm run test:conversation
```

Expected shape:

```
======================================================================
Conversation 1 — establishing memories (session s1)
======================================================================

[msg 1] (s1) > Hi! I prefer Python over TypeScript, and I work at Acme Corp as a senior engineer.
< Nice to meet you! I'll keep that in mind — Python it is. What are you working on at Acme?

[msg 2] (s1) > I am working on migrating our monolith to microservices. We use PostgreSQL and Redis.
< Got it — monolith to microservices with Postgres and Redis is a meaty project. Happy to help think through it.

======================================================================
Conversation 2 — testing recall (NEW session s2, same user)
======================================================================

[msg 1] (s2) > Can you recommend a good framework for my project?
< Since you're working in Python on a microservices migration, FastAPI is
worth a close look — it fits that architecture well and you mentioned
you're already using Postgres and Redis, both of which it integrates with cleanly...

Check: does the reply above reference Python and/or the microservices migration
without you having restated those facts in session s2? That's cross-session recall via hybrid search.
```

The exact wording will vary — what matters is that session `s2`'s answer
draws on facts only established in session `s1`, with nothing repeated by
you. That confirms `memory_search` ran automatically and `hybridSearch`
retrieved the right rows.

**Verify at the database level**, per the lab's own check:
```bash
sqlite3 memory.db "SELECT user_id, category, content FROM memories WHERE user_id = 'user1';"
```
You should see multiple rows spanning `preference` (Python), `fact`
(Acme Corp, senior engineer), and `context` (monolith migration, Postgres,
Redis) — the model deciding on its own what was worth saving and under
which category.

## 4. Run it as an API

```bash
npm run build && npm start
```

```bash
curl http://localhost:8000/health

curl -X POST http://localhost:8000/chat \
  -H "Content-Type: application/json" \
  -d '{"user_id": "user1", "message": "Hi! I prefer Python over TypeScript, and I work at Acme Corp as a senior engineer.", "session_id": "s1"}'

curl -X POST http://localhost:8000/chat \
  -H "Content-Type: application/json" \
  -d '{"user_id": "user1", "message": "I am working on migrating our monolith to microservices. We use PostgreSQL and Redis.", "session_id": "s1"}'

curl -X POST http://localhost:8000/chat \
  -H "Content-Type: application/json" \
  -d '{"user_id": "user1", "message": "Can you recommend a good framework for my project?", "session_id": "s2"}'
```

Then reset the session:
```bash
curl -X POST http://localhost:8000/chat/reset \
  -H "Content-Type: application/json" \
  -d '{"session_id": "s1"}'
# {"status":"cleared"}
```

## 5. Deploy

```bash
railway login
railway init
railway up
```

Then in the Railway dashboard:
1. Set `GOOGLE_API_KEY` as an environment variable.
2. Confirm `EMBEDDING_PROVIDER=gemini` is set (the `Dockerfile` sets this
   as a default, but double-check — Ollama has no server to talk to in
   this container).
3. Add a persistent **volume** mounted at `/app/data` so `memory.db`
   survives redeploys.

Verify: `curl https://<your-app>.up.railway.app/health`.

---

## Recording your own demo

1. Start screen recording.
2. `npm run test:offline` — show all 20 checks passing.
3. `npm run test:conversation` — narrate as it runs: point out the model
   deciding on its own to call `memory_save` in session 1 without being
   told to, then `memory_search` in session 2 without being asked to
   recall anything.
4. `sqlite3 memory.db "SELECT * FROM memories;"` — show the actual rows,
   tying the conversation back to concrete persisted data.
5. Repeat steps 3–4 through the HTTP API with `curl` instead, to show the
   same behavior over the network.
6. Stop recording.
