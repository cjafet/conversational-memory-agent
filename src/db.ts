import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import type { MemoryRow, SavedMemory, VectorResult, Bm25Result, HybridResult } from "./types.js";

let db: Database.Database | undefined;

/**
 * init_db — creates the memories table, the memories_fts virtual table
 * (FTS5, porter tokenizer, indexing content + category), and the trigger
 * that keeps them in sync on insert. Idempotent — safe to call more than
 * once (e.g. on every process start).
 */
export function initDb(): Database.Database {
  if (db) return db;

  const dbPath = process.env.DB_PATH || path.join(process.cwd(), "memory.db");
  const dir = path.dirname(dbPath);
  if (dir && dir !== "." && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL,
      embedding TEXT NOT NULL,
      created_at TEXT NOT NULL,
      access_count INTEGER NOT NULL DEFAULT 0,
      last_accessed TEXT
    );
  `);

  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      content,
      category,
      content='memories',
      content_rowid='id',
      tokenize='porter'
    );
  `);

  db.exec(`
    CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts(rowid, content, category) VALUES (new.id, new.content, new.category);
    END;
  `);

  return db;
}

/** Returns the initialized DB handle, or throws if init_db hasn't run yet. */
export function getDb(): Database.Database {
  if (!db) {
    throw new Error("Database not initialized — call initDb() before using the memory store");
  }
  return db;
}

/**
 * save_memory — inserts a memory row (embedding stored as a JSON string,
 * per the TypeScript approach in the lab hints) and returns the created
 * record. The FTS5 trigger handles indexing content/category automatically.
 */
export function saveMemory(
  userId: string,
  content: string,
  category: string,
  embedding: number[]
): SavedMemory {
  const database = getDb();
  const created_at = new Date().toISOString();
  const info = database
    .prepare(
      `INSERT INTO memories (user_id, content, category, embedding, created_at, access_count, last_accessed)
       VALUES (@user_id, @content, @category, @embedding, @created_at, 0, NULL)`
    )
    .run({
      user_id: userId,
      content,
      category,
      embedding: JSON.stringify(embedding),
      created_at,
    });

  return { id: Number(info.lastInsertRowid), content, category, created_at };
}

/**
 * search_by_vector — pulls every memory for this user, computes cosine
 * similarity against the query embedding in JS (no vector index — fine at
 * lab scale, see README for what changes at production scale), and
 * returns the top `limit` sorted by vector_score descending.
 */
export function searchByVector(
  userId: string,
  queryEmbedding: number[],
  limit = 5
): VectorResult[] {
  const database = getDb();
  const rows = database
    .prepare(`SELECT * FROM memories WHERE user_id = ?`)
    .all(userId) as MemoryRow[];

  const scored: VectorResult[] = rows.map((row) => ({
    id: row.id,
    user_id: row.user_id,
    content: row.content,
    category: row.category,
    created_at: row.created_at,
    vector_score: cosineSimilarity(queryEmbedding, JSON.parse(row.embedding) as number[]),
  }));

  scored.sort((a, b) => b.vector_score - a.vector_score);
  return scored.slice(0, limit);
}

/**
 * search_by_bm25 — queries the FTS5 index with MATCH, joins back to the
 * main table for the full row, and uses FTS5's built-in `rank` column for
 * BM25 scoring. `rank` is negative by convention (more relevant = more
 * negative), so it's negated here into a positive bm25_score where higher
 * is better, matching vector_score's convention.
 */
export function searchByBm25(userId: string, query: string, limit = 5): Bm25Result[] {
  const database = getDb();
  const ftsQuery = sanitizeFtsQuery(query);
  if (!ftsQuery) return [];

  const rows = database
    .prepare(
      `SELECT m.id, m.user_id, m.content, m.category, m.created_at, memories_fts.rank AS raw_rank
       FROM memories_fts
       JOIN memories m ON m.id = memories_fts.rowid
       WHERE memories_fts MATCH ? AND m.user_id = ?
       ORDER BY memories_fts.rank
       LIMIT ?`
    )
    .all(ftsQuery, userId, limit) as Array<
    Omit<MemoryRow, "embedding" | "access_count" | "last_accessed"> & { raw_rank: number }
  >;

  return rows.map((row) => ({
    id: row.id,
    user_id: row.user_id,
    content: row.content,
    category: row.category,
    created_at: row.created_at,
    bm25_score: -row.raw_rank,
  }));
}

/**
 * hybrid_search — the core retrieval function. Pulls a larger candidate
 * pool from each of search_by_vector and search_by_bm25, min-max
 * normalizes each score set independently to [0, 1], merges by id, and
 * ranks by vector_weight * norm_vector + bm25_weight * norm_bm25.
 *
 * A candidate that only one of the two searches found still gets scored —
 * its missing side contributes 0, not excluded — so e.g. a memory with a
 * strong keyword match but mediocre semantic similarity can still surface.
 */
export function hybridSearch(
  userId: string,
  query: string,
  queryEmbedding: number[],
  limit = 5,
  vectorWeight = 0.7,
  bm25Weight = 0.3
): HybridResult[] {
  const poolSize = Math.max(limit * 4, 20);
  const vectorResults = searchByVector(userId, queryEmbedding, poolSize);
  const bm25Results = searchByBm25(userId, query, poolSize);

  const vectorScores = new Map(vectorResults.map((r) => [r.id, r.vector_score]));
  const bm25Scores = new Map(bm25Results.map((r) => [r.id, r.bm25_score]));
  const normVector = minMaxNormalize(vectorScores);
  const normBm25 = minMaxNormalize(bm25Scores);

  const byId = new Map<number, VectorResult | Bm25Result>();
  for (const r of vectorResults) byId.set(r.id, r);
  for (const r of bm25Results) if (!byId.has(r.id)) byId.set(r.id, r);

  const merged: HybridResult[] = [...byId.entries()].map(([id, row]) => {
    const normV = normVector.get(id) ?? 0;
    const normB = normBm25.get(id) ?? 0;
    return {
      id,
      user_id: row.user_id,
      content: row.content,
      category: row.category,
      created_at: row.created_at,
      vector_score: vectorScores.get(id) ?? 0,
      bm25_score: bm25Scores.get(id) ?? 0,
      hybrid_score: vectorWeight * normV + bm25Weight * normB,
    };
  });

  merged.sort((a, b) => b.hybrid_score - a.hybrid_score);
  return merged.slice(0, limit);
}

/** dot(a,b) / (norm(a) * norm(b)). Returns 0 for zero-vectors instead of NaN. */
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Min-max normalization to [0, 1]. Per spec: when max === min (including
 * the single-candidate case), treat the range as 1.0 rather than dividing
 * by zero — that makes every score in a degenerate set normalize to 0,
 * not 1, which is the literal (score - min) / 1 behavior.
 */
export function minMaxNormalize(scores: Map<number, number>): Map<number, number> {
  const values = [...scores.values()];
  const result = new Map<number, number>();
  if (values.length === 0) return result;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max === min ? 1.0 : max - min;

  for (const [id, v] of scores) {
    result.set(id, (v - min) / range);
  }
  return result;
}

/**
 * Strips FTS5 syntax characters that would otherwise throw a MATCH syntax
 * error on arbitrary user input (quotes, colons, parens, +/-). Simple by
 * design — good enough for keyword queries, not a full query-language
 * escape.
 */
function sanitizeFtsQuery(query: string): string {
  return query
    .replace(/[":()+\-*^]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}
