// Checks the parts of this project that don't require Ollama or a Gemini
// API key: DB schema creation, save/search/hybrid-search logic, cosine
// similarity, min-max normalization, the memory tool dispatcher's
// validation paths, and the API's request validation. Uses a temp SQLite
// file, deleted at the end. Run with `npm run test:offline`.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDbPath = path.join(os.tmpdir(), `memory-agent-test-${Date.now()}.db`);
process.env.DB_PATH = tmpDbPath;

const { initDb, getDb, saveMemory, searchByBm25, hybridSearch, cosineSimilarity, minMaxNormalize } =
  await import("../src/db.js");
const { executeMemoryTool } = await import("../src/executors.js");
const { app } = await import("../src/server.js");

let failures = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ok  - ${message}`);
  } else {
    console.error(`  FAIL - ${message}`);
    failures++;
  }
}

async function main() {
  console.log("init_db");
  {
    initDb();
    const db = getDb();
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type IN ('table','trigger')`)
      .all() as { name: string }[];
    const names = tables.map((t) => t.name);
    assert(names.includes("memories"), "creates the memories table");
    assert(names.includes("memories_fts"), "creates the memories_fts virtual table");
    assert(names.includes("memories_ai"), "creates the insert trigger");
  }

  console.log("save_memory + FTS sync");
  {
    const saved = saveMemory("u1", "User prefers Python over TypeScript", "preference", [1, 0, 0]);
    assert(typeof saved.id === "number", "returns a numeric id");
    const db = getDb();
    const ftsRow = db.prepare(`SELECT * FROM memories_fts WHERE rowid = ?`).get(saved.id);
    assert(!!ftsRow, "row appears in memories_fts via the insert trigger");
  }

  console.log("search_by_bm25 keyword isolation");
  {
    saveMemory("u2", "The user works at Acme Corp as a senior engineer", "fact", [0, 1, 0]);
    saveMemory("u2", "The user is migrating a monolith to microservices", "context", [0, 0, 1]);
    saveMemory("u2", "The user uses PostgreSQL and Redis", "context", [1, 1, 0]);
    saveMemory("u2", "The user prefers email over phone contact", "preference", [0, 1, 1]);

    const results = searchByBm25("u2", "microservices", 10);
    assert(results.length === 1, "a distinctive keyword returns exactly the one matching memory");
    assert(
      results.length > 0 && results[0].content.includes("microservices"),
      "the returned memory actually contains the keyword"
    );
    assert(
      results.length > 0 && typeof results[0].bm25_score === "number" && results[0].bm25_score > 0,
      "bm25_score is populated and positive (rank negated correctly)"
    );
  }

  console.log("hybrid_search");
  {
    const results = hybridSearch("u2", "microservices architecture", [0, 0, 1], 5);
    assert(results.length > 0, "returns results");
    assert(
      results.every((r) => "hybrid_score" in r && "vector_score" in r && "bm25_score" in r),
      "every result has hybrid_score, vector_score, and bm25_score"
    );
    const sorted = [...results].sort((a, b) => b.hybrid_score - a.hybrid_score);
    assert(
      JSON.stringify(results) === JSON.stringify(sorted),
      "results are sorted by hybrid_score descending"
    );
  }

  console.log("cosine_similarity");
  {
    assert(Math.abs(cosineSimilarity([1, 0, 0], [1, 0, 0]) - 1) < 1e-9, "identical vectors score ~1");
    assert(Math.abs(cosineSimilarity([1, 0, 0], [0, 1, 0]) - 0) < 1e-9, "orthogonal vectors score ~0");
    assert(cosineSimilarity([0, 0, 0], [1, 2, 3]) === 0, "a zero-vector returns 0, not NaN");
  }

  console.log("min_max_normalize edge case");
  {
    const uniform = new Map([[1, 5], [2, 5], [3, 5]]);
    const normUniform = minMaxNormalize(uniform);
    assert(
      [...normUniform.values()].every((v) => v === 0),
      "when max === min, range is treated as 1.0 so all scores normalize to 0"
    );

    const spread = new Map([[1, 0], [2, 5], [3, 10]]);
    const normSpread = minMaxNormalize(spread);
    assert(normSpread.get(1) === 0 && normSpread.get(3) === 1, "min maps to 0 and max maps to 1");
  }

  console.log("execute_memory_tool validation (no network required)");
  {
    const unknown = await executeMemoryTool("not_a_real_tool", {}, "u3");
    assert(unknown.startsWith("Error:"), "unknown tool name returns an error string, not a throw");

    const badCategory = await executeMemoryTool(
      "memory_save",
      { content: "test", category: "not_a_real_category" },
      "u3"
    );
    assert(
      badCategory.startsWith("Error:") && badCategory.includes("category"),
      "invalid category is rejected before any embedding call is made"
    );

    const emptyQuery = await executeMemoryTool("memory_search", { query: "" }, "u3");
    assert(emptyQuery.startsWith("Error:"), "empty query is rejected before any embedding call is made");
  }

  console.log("POST /chat validation");
  {
    const res1 = await app.request("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert(res1.status === 400, "rejects a request with no user_id or message");

    const res2 = await app.request("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u1" }),
    });
    assert(res2.status === 400, "rejects a request missing message");
  }

  console.log("POST /chat/reset");
  {
    const res = await app.request("/chat/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: "does-not-exist" }),
    });
    const body = await res.json();
    assert(res.status === 200 && body.status === "not_found", "resetting an unknown session reports not_found");
  }

  console.log("GET /health");
  {
    const res = await app.request("/health");
    const body = await res.json();
    assert(res.status === 200 && body.status === "ok", "returns { status: 'ok' }");
  }

  console.log();
  if (failures > 0) {
    console.error(`${failures} check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log("All offline checks passed.");
  }

  fs.rmSync(tmpDbPath, { force: true });
  fs.rmSync(`${tmpDbPath}-wal`, { force: true });
  fs.rmSync(`${tmpDbPath}-shm`, { force: true });
}

main();
