export type MemoryCategory = "preference" | "fact" | "decision" | "context" | "general";

export interface MemoryRow {
  id: number;
  user_id: string;
  content: string;
  category: string;
  embedding: string; // JSON-serialized number[]
  created_at: string;
  access_count: number;
  last_accessed: string | null;
}

export interface SavedMemory {
  id: number;
  content: string;
  category: string;
  created_at: string;
}

export interface VectorResult {
  id: number;
  user_id: string;
  content: string;
  category: string;
  created_at: string;
  vector_score: number;
}

export interface Bm25Result {
  id: number;
  user_id: string;
  content: string;
  category: string;
  created_at: string;
  bm25_score: number;
}

export interface HybridResult {
  id: number;
  user_id: string;
  content: string;
  category: string;
  created_at: string;
  vector_score: number;
  bm25_score: number;
  hybrid_score: number;
}

export interface ChatResult {
  response: string;
  session_id: string;
}
