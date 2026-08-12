import { SchemaType, type Tool } from "@google/generative-ai";

export const VALID_CATEGORIES = ["preference", "fact", "decision", "context", "general"] as const;

export const MEMORY_TOOLS: Tool[] = [
  {
    functionDeclarations: [
      {
        name: "memory_search",
        description:
          "Search the user's long-term memory for relevant information from past conversations — preferences, facts, decisions, or project context. Use this when the user references something from a prior interaction, asks what you know about them, or when recalling their preferences/context would make your answer better — not for every single message.",
        parameters: {
          type: SchemaType.OBJECT,
          properties: {
            query: {
              type: SchemaType.STRING,
              description: "What to search memory for",
            },
            limit: {
              type: SchemaType.INTEGER,
              description: "Maximum number of memories to return. Defaults to 5.",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "memory_save",
        description:
          "Save a durable, important fact the user just shared — a preference, a fact about them, a decision they made, or context about their project — so it can be recalled in future conversations. Do not save trivial small talk or information you already have saved.",
        parameters: {
          type: SchemaType.OBJECT,
          properties: {
            content: {
              type: SchemaType.STRING,
              description: "The fact to remember, written concisely and in third person (e.g. 'Prefers Python over TypeScript')",
            },
            category: {
              type: SchemaType.STRING,
              format: "enum",
              enum: [...VALID_CATEGORIES],
              description: "The category this memory belongs to",
            },
          },
          required: ["content", "category"],
        },
      },
    ],
  },
];
