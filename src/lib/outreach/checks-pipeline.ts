// Task R6b-1 (EN428 C4, C5): the checks seam, owned by lane 2. R6b-2 calls runChecks from the engine's ai_draft step (src/lib/automation/step.ts)
// and stores the result with saveCheck; R6b-3 fills the Fact check in runChecks. A check is passed only when the Rules check passed and the
// Fact check says supported (outreach_checks.passed, computed in SQL), so nothing is sendable while the Fact check is pending.
import { DbError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { FactSheet } from "./fact-sheet";
import { type CheckCtx, type RuleProblem, rulesCheck } from "./rules-check";
import { contentSha256, type DraftStructure, type RenderCtx, type RenderedDraft, renderDraft } from "./structure";

export type FactResult = "pending" | "supported" | "unsupported" | "unavailable";
export type ChecksResult = { rendered: RenderedDraft; rules: RuleProblem[]; fact: FactResult; factReasons: string[] };

/** Renders the draft and runs the Rules check; the Fact check stays "pending" until R6b-3. */
export async function runChecks(input: { structure: DraftStructure; sheet: FactSheet; ctx: CheckCtx; render: RenderCtx }): Promise<ChecksResult> {
  const rendered = renderDraft(input.structure, input.sheet, input.render);
  const rules = rulesCheck(input.structure, rendered, input.sheet, input.ctx);
  return { rendered, rules, fact: "pending", factReasons: [] };
}

/** Which draft a check is for: a lead's first email (before it has an enrollment), an engine step, or the answer to a reply. */
export type CheckKey =
  | { kind: "draft"; step: number }
  | { kind: "draft"; enrollmentId: number; nodeId: string; visitNo: number }
  | { kind: "answer"; replyMessageId: number };

const orNull = <T>(value: T | null) => value as T;

/** Stores the check as the key's next revision (the one before it is superseded); its id. Through scopedDb for Trifecta's own account. */
export async function saveCheck(
  db: ScopedDb,
  input: { leadId: number; key: CheckKey; structure: DraftStructure; sheet: FactSheet; result: ChecksResult },
): Promise<number> {
  const { key, result } = input;
  const { data, error } = await db.rpc("outreach_check_save", {
    p_lead_id: input.leadId,
    p_kind: key.kind,
    p_step: orNull("step" in key ? key.step : null),
    p_enrollment_id: orNull("enrollmentId" in key ? key.enrollmentId : null),
    p_node_id: orNull("nodeId" in key ? key.nodeId : null),
    p_visit_no: orNull("visitNo" in key ? key.visitNo : null),
    p_reply_message_id: orNull("replyMessageId" in key ? key.replyMessageId : null),
    p_content_sha256: contentSha256(result.rendered),
    p_structure: input.structure as Json,
    p_company_name: input.sheet.company.find((f) => f.id === "company_name")?.value ?? "",
    p_rules_result: result.rules.length === 0 ? "passed" : "refused",
    p_rules_problems: result.rules as Json,
    p_fact_result: orNull(result.fact === "pending" ? null : result.fact),
    p_fact_reasons: result.factReasons,
  });
  if (error || data === null) throw new DbError("save the check", error?.code);
  return data;
}
