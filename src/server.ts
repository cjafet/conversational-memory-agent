import { Hono } from "hono";
import { chat as runChat, resetSession } from "./agent.js";

interface ChatRequestBody {
  user_id?: unknown;
  message?: unknown;
  session_id?: unknown;
}

export const app = new Hono();

app.get("/health", (c) => c.json({ status: "ok" }));

app.post("/chat", async (c) => {
  let body: ChatRequestBody;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Request body must be valid JSON" }, 400);
  }

  const { user_id, message } = body;
  if (typeof user_id !== "string" || user_id.trim().length === 0) {
    return c.json({ error: "'user_id' is required and must be a non-empty string" }, 400);
  }
  if (typeof message !== "string" || message.trim().length === 0) {
    return c.json({ error: "'message' is required and must be a non-empty string" }, 400);
  }

  const sessionId =
    typeof body.session_id === "string" && body.session_id.trim().length > 0
      ? body.session_id
      : generateSessionId(user_id);

  try {
    const result = await runChat(user_id, message.trim(), sessionId);
    return c.json(result);
  } catch (err) {
    const errMessage = err instanceof Error ? err.message : String(err);
    return c.json({ error: errMessage }, 500);
  }
});

app.post("/chat/reset", async (c) => {
  let sessionId: string | undefined;

  try {
    const body = (await c.req.json()) as { session_id?: unknown };
    if (typeof body.session_id === "string") sessionId = body.session_id;
  } catch {
    // no/invalid JSON body — fall back to a query param
  }
  if (!sessionId) {
    const fromQuery = c.req.query("session_id");
    if (fromQuery) sessionId = fromQuery;
  }

  if (!sessionId) {
    return c.json({ error: "'session_id' is required (in the JSON body or as a query param)" }, 400);
  }

  const existed = resetSession(sessionId);
  return c.json({ status: existed ? "cleared" : "not_found" });
});

function generateSessionId(userId: string): string {
  return `${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
