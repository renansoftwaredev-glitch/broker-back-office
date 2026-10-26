// Task R6b-1 (EN428 C4, C5; fix round 1, Ruling EN444): the checks seam, owned by lane 2. R6b-2 calls runChecks from the engine's ai_draft
// step (src/lib/automation/step.ts) and stores the result with saveCheck; R6b-3 fills the Fact check in runChecks. A check is passed only when
// the Rules check passed and the Fact check says supported (outreach_checks.passed, computed in SQL), so nothing is sendable while the Fact
// check is pending.
import { DbError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { FactSheet } from "./fact-sheet";
import { type CheckCtx, type RuleProblem, rulesCheck } from "./rules-check";
import { contentSha256, type DraftStructure, draftStructureSchema, type RenderCtx, type RenderedDraft, renderDraft } from "./structure";

export type FactResult = "pending" | "supported" | "unsupported" | "unavailable";
/** What was checked (null when the writer's output failed the schema), as rendered, and both checks' results. */
export type ChecksResult = { structure: DraftStructure | null; rendered: RenderedDraft | null; rules: RuleProblem[]; fact: FactResult; factReasons: string[] };

/**
 * Validates the writer's output (review M3: malformed output is a STRUCTURE refusal, never an exception), renders it and runs the Rules
 * check; the Fact check stays "pending" until R6b-3.
 */
export async function runChecks(input: { structure: unknown; sheet: FactSheet; ctx: CheckCtx; render: RenderCtx }): Promise<ChecksResult> {
  const parsed = draftStructureSchema.safeParse(input.structure);
  if (!parsed.success) {
    const rules = parsed.error.issues.map((i): RuleProblem => ({ code: "STRUCTURE", at: "draft", message: i.message }));
    return { structure: null, rendered: null, rules, fact: "pending", factReasons: [] };
  }
  const rendered = renderDraft(parsed.data, input.sheet, input.render);
  return { structure: parsed.data, rendered, rules: rulesCheck(parsed.data, rendered, input.sheet, input.ctx), fact: "pending", factReasons: [] };
}

/** Which draft a check is for: a lead's first email (before it has an enrollment), an engine step, or the answer to a reply. */
export type CheckKey =
  | { kind: "draft"; step: number }
  | { kind: "draft"; enrollmentId: number; nodeId: string; visitNo: number }
  | { kind: "answer"; replyMessageId: number };

const orNull = <T>(value: T | null) => value as T;

/**
 * Stores the checked draft as the key's next revision (the one before it is superseded); its id. Through scopedDb for Trifecta's own account.
 * The structure, hash, company name, sender and earlier message all come from the one result (review M4), so they always belong together.
 */
export async function saveCheck(db: ScopedDb, input: { leadId: number; key: CheckKey; result: ChecksResult }): Promise<number> {
  const { key, result } = input;
  if (!result.structure || !result.rendered) throw new Error("Output that failed the schema is refused, not stored.");
  const { data, error } = await db.rpc("outreach_check_save", {
    p_lead_id: input.leadId,
    p_kind: key.kind,
    p_step: orNull("step" in key ? key.step : null),
    p_enrollment_id: orNull("enrollmentId" in key ? key.enrollmentId : null),
    p_node_id: orNull("nodeId" in key ? key.nodeId : null),
    p_visit_no: orNull("visitNo" in key ? key.visitNo : null),
    p_reply_message_id: orNull("replyMessageId" in key ? key.replyMessageId : null),
    p_content_sha256: contentSha256(result.rendered),
    p_structure: result.structure as Json,
    p_company_name: result.rendered.companyName ?? "",
    p_sender_id: orNull(result.rendered.senderPersonId),
    p_previous_message_id: orNull(result.rendered.previous?.messageId ?? null),
    p_rules_result: result.rules.length === 0 ? "passed" : "refused",
    p_rules_problems: result.rules as Json,
    p_fact_result: orNull(result.fact === "pending" ? null : result.fact),
    p_fact_reasons: result.factReasons,
    // Task R6b-2: the text the hash is of, which an approval and step 1's send copy (the table binds it to the hash)
    p_subject: result.rendered.subject,
    p_body: result.rendered.body,
  });
  if (error || data === null) throw new DbError("save the check", error?.code);
  return data;
}
