import { GoogleGenerativeAI, type ChatSession, type Part } from "@google/generative-ai";
import { MEMORY_TOOLS } from "./tools.js";
import { executeMemoryTool } from "./executors.js";
import type { ChatResult } from "./types.js";

const MODEL_NAME = "gemini-2.0-flash";
const MAX_ITERATIONS = 10;

const SYSTEM_PROMPT = `You are a helpful assistant with persistent memory across conversations, for a
single user at a time.

- At the start of a conversation, or whenever the user references something that sounds like it
  depends on prior context, search memory before assuming you don't know something about them.
- When the user shares something durable — a preference, a fact about themselves, a decision, or
  project context — save it to memory. Skip trivial or redundant information you already have.
- When the user references a past interaction ("like I mentioned", "as you know", "what do you
  know about me"), search memory rather than asking them to repeat themselves.
- Use memory naturally: don't narrate that you're searching or saving memories, just do it and
  respond conversationally, the way a person with a good memory would.`;

interface SessionEntry {
  chat: ChatSession;
  userId: string;
}

// Session management: an in-process map of active chat sessions keyed by
// session_id. This is fine for a single-instance dev/demo deployment; see
// README for what changes to run this across multiple server instances.
const sessions = new Map<string, SessionEntry>();

function getModel(genAI: GoogleGenerativeAI) {
  return genAI.getGenerativeModel({
    model: MODEL_NAME,
    tools: MEMORY_TOOLS,
    systemInstruction: SYSTEM_PROMPT,
  });
}

/**
 * chat — gets or creates a session, sends the user's message, and loops
 * (up to MAX_ITERATIONS) executing any requested memory tool calls and
 * sending results back, until Gemini responds with plain text.
 */
export async function chat(
  userId: string,
  userMessage: string,
  sessionId: string
): Promise<ChatResult> {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GOOGLE_API_KEY is not set. Get a free key at https://aistudio.google.com and set it in .env"
    );
  }

  let entry = sessions.get(sessionId);
  if (entry && entry.userId !== userId) {
    throw new Error(
      `session '${sessionId}' is already associated with a different user_id; use a new session_id`
    );
  }
  if (!entry) {
    const genAI = new GoogleGenerativeAI(apiKey);
    entry = { chat: getModel(genAI).startChat(), userId };
    sessions.set(sessionId, entry);
  }

  let response = (await entry.chat.sendMessage(userMessage)).response;

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    const calls = response.functionCalls();

    if (!calls || calls.length === 0) {
      return { response: response.text(), session_id: sessionId };
    }

    // A single turn can request multiple tool calls (e.g. search memory,
    // then save a new fact) — execute all of them and send all responses
    // back together in one message.
    const responseParts: Part[] = [];
    for (const call of calls) {
      const output = await executeMemoryTool(call.name, call.args as Record<string, unknown>, userId);
      responseParts.push({
        functionResponse: { name: call.name, response: { result: output } },
      });
    }

    response = (await entry.chat.sendMessage(responseParts)).response;
  }

  return {
    response:
      "I wasn't able to finish that after several memory operations — could you rephrase or split that into a simpler question?",
    session_id: sessionId,
  };
}

/** Clears a session. Returns true if a session existed and was removed. */
export function resetSession(sessionId: string): boolean {
  return sessions.delete(sessionId);
}
