import { GoogleGenerativeAI } from "@google/generative-ai";

const OLLAMA_TIMEOUT_MS = 30_000;

/**
 * get_embedding — converts text to a float vector.
 *
 * Two providers, chosen via EMBEDDING_PROVIDER:
 *
 *  - "ollama" (default, matches the lab spec): calls a local Ollama server
 *    running the all-minilm model. Requires `ollama serve` running and
 *    `ollama pull all-minilm` done beforehand. Produces 384-dim vectors.
 *
 *  - "gemini": calls Gemini's hosted text-embedding-004 model via
 *    GOOGLE_API_KEY — no local process to run. This exists because Ollama
 *    can't run on Railway/Render as a plain Node service (it's a separate
 *    binary + model download), which conflicts with this lab's own
 *    "Deployed to Railway or Render" deliverable if you stick with Ollama.
 *    Use "ollama" for local dev to match the lab exactly; switch to
 *    "gemini" for the deployed instance. See README for details.
 */
export async function getEmbedding(text: string): Promise<number[]> {
  const provider = (process.env.EMBEDDING_PROVIDER || "ollama").toLowerCase();
  if (provider === "gemini") return getGeminiEmbedding(text);
  return getOllamaEmbedding(text);
}

async function getOllamaEmbedding(text: string): Promise<number[]> {
  const url = process.env.OLLAMA_URL || "http://localhost:11434/api/embeddings";

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "all-minilm", prompt: text }),
      signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(
      `Could not reach Ollama at ${url}. Is \`ollama serve\` running and have you run \`ollama pull all-minilm\`? ` +
        `(${err instanceof Error ? err.message : String(err)})`
    );
  }

  if (!res.ok) {
    throw new Error(`Ollama embeddings request failed: ${res.status} ${res.statusText}`);
  }

  const data = (await res.json()) as { embedding?: number[] };
  if (!Array.isArray(data.embedding)) {
    throw new Error("Ollama response did not include an 'embedding' array");
  }
  return data.embedding;
}

async function getGeminiEmbedding(text: string): Promise<number[]> {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    throw new Error("GOOGLE_API_KEY is required when EMBEDDING_PROVIDER=gemini");
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: "text-embedding-004" });
  const result = await model.embedContent(text);
  return result.embedding.values;
}
