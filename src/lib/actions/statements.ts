"use server";
// Task F1-3b: stub for the failing-first commit (every name exported, nothing built).
import type { ActionResult } from "./result";

export async function readStatements(_input: { opportunity_id: number; document_ids?: number[] }): Promise<ActionResult<{ queued: number } | { stepUp: true }>> {
  throw new Error("not built");
}
export async function readStatementAgain(_input: { read_id: number }): Promise<ActionResult<{ queued: number } | { stepUp: true }>> {
  throw new Error("not built");
}
export async function discardStatementRead(_input: { read_id: number }): Promise<ActionResult<{ discarded: true }>> {
  throw new Error("not built");
}
export async function confirmStatementFigure(_input: { opportunity_id: number; key: string; value: number; note: string; seen_at: string }): Promise<ActionResult<{ confirmed: true }>> {
  throw new Error("not built");
}
