import { getEmbedding } from "./embeddings.js";
import { hybridSearch, saveMemory } from "./db.js";
import { VALID_CATEGORIES } from "./tools.js";

interface MemorySearchInput {
  query: string;
  limit?: number;
}

interface MemorySaveInput {
  content: string;
  category: string;
}

/**
 * execute_memory_tool — routes a tool call by name and NEVER throws.
 * Failures come back as "Error: ..." strings so the agent loop can feed
 * them straight to Gemini as the function's result, the same pattern as
 * the earlier labs' execute_tool routers.
 */
export async function executeMemoryTool(
  name: string,
  input: Record<string, unknown>,
  userId: string
): Promise<string> {
  try {
    switch (name) {
      case "memory_search":
        return await executeMemorySearch(input as unknown as MemorySearchInput, userId);
      case "memory_save":
        return await executeMemorySave(input as unknown as MemorySaveInput, userId);
      default:
        return `Error: unknown tool "${name}"`;
    }
  } catch (err) {
    return `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function executeMemorySearch(input: MemorySearchInput, userId: string): Promise<string> {
  if (typeof input.query !== "string" || input.query.trim().length === 0) {
    throw new Error("'query' is required and must be a non-empty string");
  }
  const limit = typeof input.limit === "number" && input.limit > 0 ? Math.floor(input.limit) : 5;

  const queryEmbedding = await getEmbedding(input.query);
  const results = hybridSearch(userId, input.query, queryEmbedding, limit);

  if (results.length === 0) {
    return "No relevant memories found.";
  }

  return results
    .map(
      (r) =>
        `[Score: ${r.hybrid_score.toFixed(2)}] (${r.category}) ${r.content} (saved: ${r.created_at})`
    )
    .join("\n");
}

async function executeMemorySave(input: MemorySaveInput, userId: string): Promise<string> {
  if (typeof input.content !== "string" || input.content.trim().length === 0) {
    throw new Error("'content' is required and must be a non-empty string");
  }
  if (!VALID_CATEGORIES.includes(input.category as (typeof VALID_CATEGORIES)[number])) {
    throw new Error(`'category' must be one of ${VALID_CATEGORIES.join(", ")}`);
  }

  const embedding = await getEmbedding(input.content);
  const saved = saveMemory(userId, input.content.trim(), input.category, embedding);

  return `Saved memory #${saved.id}: "${saved.content}" (${saved.category})`;
}
