import "dotenv/config";
import { initDb } from "../src/db.js";
import { chat } from "../src/agent.js";

initDb();

async function send(label: string, userId: string, message: string, sessionId: string) {
  console.log(`\n[${label}] (${sessionId}) > ${message}`);
  const result = await chat(userId, message, sessionId);
  console.log(`< ${result.response}`);
  return result;
}

async function main() {
  const userId = "user1";

  console.log("=".repeat(70));
  console.log("Conversation 1 — establishing memories (session s1)");
  console.log("=".repeat(70));
  await send(
    "msg 1",
    userId,
    "Hi! I prefer Python over TypeScript, and I work at Acme Corp as a senior engineer.",
    "s1"
  );
  await send(
    "msg 2",
    userId,
    "I am working on migrating our monolith to microservices. We use PostgreSQL and Redis.",
    "s1"
  );

  console.log("\n" + "=".repeat(70));
  console.log("Conversation 2 — testing recall (NEW session s2, same user)");
  console.log("=".repeat(70));
  await send("msg 1", userId, "Can you recommend a good framework for my project?", "s2");

  console.log(
    "\nCheck: does the reply above reference Python and/or the microservices migration " +
      "without you having restated those facts in session s2? That's cross-session recall via hybrid search."
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
