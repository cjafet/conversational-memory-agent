import "dotenv/config";
import { serve } from "@hono/node-server";
import { app } from "./server.js";
import { initDb } from "./db.js";

initDb();

const port = Number(process.env.PORT) || 8000;

serve({ fetch: app.fetch, port }, (info) => {
  console.error(`Memory agent API listening on http://localhost:${info.port}`);

  if (!process.env.GOOGLE_API_KEY) {
    console.error("WARNING: GOOGLE_API_KEY is not set — /chat will fail until it is.");
  }

  const provider = (process.env.EMBEDDING_PROVIDER || "ollama").toLowerCase();
  if (provider === "ollama") {
    const url = process.env.OLLAMA_URL || "http://localhost:11434/api/embeddings";
    console.error(
      `Using Ollama for embeddings at ${url} — make sure \`ollama serve\` is running and ` +
        "you've run `ollama pull all-minilm`. Set EMBEDDING_PROVIDER=gemini to use a hosted " +
        "embedding model instead (useful when deploying, since Ollama won't run on Railway/Render as-is)."
    );
  } else {
    console.error("Using Gemini's hosted text-embedding-004 for embeddings.");
  }
});
