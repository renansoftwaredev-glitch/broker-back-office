import "server-only";
// Task F1-3b: stub for the failing-first commit (every name exported, nothing built).
import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiError } from "@/lib/ai/step";
import type { Database } from "@/lib/database.types";
import type { SavedPeriod } from "./statements";

export const WORKER_BUDGET_MS = 290_000;
export const RETRY_MINUTES = [] as readonly number[];
const notBuilt = (): never => {
  throw new Error("not built");
};
export function retryAt(_attempts: number, _now = Date.now()): string | null {
  return notBuilt();
}
export function failureCode(_error: AiError): string {
  return notBuilt();
}
export async function runStatementWorker(_p: { admin: SupabaseClient<Database>; client?: Anthropic; started?: number }): Promise<{ read: number | null; outcome?: "read" | "retry" | "failed" | "lost" }> {
  return notBuilt();
}
export async function dealPeriods(_db: SupabaseClient<Database>, _opportunityId: number): Promise<SavedPeriod[]> {
  return notBuilt();
}
