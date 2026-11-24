// Task AIO-1 Part B (B2): a client's confirmed standing rules that are on, for the prompts that read them first (Suggested replies,
// Auto-pilot, its second check and the receptionist), oldest first, at most 30. Each passes ruleProblem again here, so a rule written
// around the save's checks never reaches a prompt. A failed read throws: the caller's reply is not written without its rules.
import "server-only";
import { DbError } from "@/lib/automation/errors";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { RULES_MAX, ruleProblem } from "./rule-words";

export async function loadRules(db: ScopedDb, business = ""): Promise<string[]> {
  const { data, error } = await db.select("ai_rules", "body").eq("status", "confirmed").eq("active", true).order("id").limit(RULES_MAX);
  if (error) throw new DbError("read the AI rules", error.code);
  return ((data ?? []) as { body: string }[]).map((r) => r.body).filter((body) => ruleProblem(body, business) === null);
}
