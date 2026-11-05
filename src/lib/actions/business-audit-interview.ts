"use server";

// Task AR-2 (ai-readiness-spec.md revision 2.1, §5, §6, §14.3, §15): the owner interview's actions, in their own file (M4): Save draft,
// Save and finish, and Clear. Thin, as the audit's other actions: zod first, then the member's own session calls AR-1's definers
// (business_audit_interview_save and _clear), which check the member again (aal2, the account, BA009-BA012) and answer with a code shown in
// words (CODE_MESSAGES). The answers are checked with AR-3a's save schema (and its finish rules for Save and finish); every problem comes
// back against its field in plain words, so the form can list them all at once. C360: only the parsed answers go to the definer, never the
// posted ones, so a __proto__ or any key no question asks never reaches the database (the definer refuses unknown keys as well, C359).
import { refresh } from "next/cache";
import { z } from "zod";
import {
  ANSWER_KEYS, answersFinishSchema, answersSaveSchema, BOUNDS, BUSINESS_TYPES, type BusinessType, HOW, PACK_BUSINESS_TYPES, QUESTIONS, TASKS, type TaskKey,
} from "@/lib/business-audit/readiness-registry";
import type { Json } from "@/lib/database.types";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId } from "./common";
import type { ActionResult } from "./result";

// The generated types call every argument non-null; null is "none" to the definer.
const orNull = <T>(value: T | null | undefined) => (value ?? null) as T;

const ids = z.object({ clientId: recordId(), auditId: recordId() });
const saveSchema = ids.extend({
  businessType: z.enum(BUSINESS_TYPES).nullable(),
  how: z.enum(HOW).nullable(),
  ownerAgreed: z.boolean(),
  notHealth: z.boolean(),
  answers: z.unknown(), // AR-3a's schema below, so each problem gets its field's words
});
type SaveInput = z.input<typeof saveSchema>;

const UNKNOWN_KEY = "The answers hold a question the interview does not ask.";
const range = (key: keyof typeof BOUNDS) => `from ${BOUNDS[key][0]} to ${BOUNDS[key][1]}`;
const WORDS: Record<string, string> = {
  office_hours_week: `Enter the total office hours a week, ${range("office_hours_week")}.`,
  wage: `Enter the wage an hour in dollars, ${range("wage")}, to the nearest 50 cents, or leave it blank.`,
};

// A field's own words for any value the save schema refuses (zod's own messages are not shown to people); each names its question, so the
// form's list of problems reads on its own.
function wordsFor(issue: z.core.$ZodIssue): { field: string; words: string } {
  const key = issue.path[0];
  if (key === undefined || !(ANSWER_KEYS as readonly PropertyKey[]).includes(key)) {
    const unknown = key !== undefined || issue.code === "unrecognized_keys";
    return { field: "answers", words: unknown ? UNKNOWN_KEY : issue.code === "custom" ? issue.message : "The answers are numbers and choices only." };
  }
  const name = String(key);
  const task = name.startsWith("hours_") ? TASKS[name.slice("hours_".length) as TaskKey] : undefined;
  const words = WORDS[name]
    ?? (task ? `Enter the hours a week for: ${task.label}, ${range("hours")}, in half hours.` : `Choose one of the answers to: ${QUESTIONS.find((q) => q.key === name)?.text}`);
  return { field: `answers.${name}`, words };
}

async function save(input: SaveInput, done: boolean): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(saveSchema, input);
    const { data: audit, error } = await supabase.from("business_audits").select("pack_key").eq("client_id", data.clientId).eq("id", data.auditId).maybeSingle();
    if (error) throw dbFailure(error, "load the audit");
    if (!audit) throw fail("Audit not found.");
    // the audit's industry sets the business type (§6.2 M4); with no industry, question 0b does
    const type: BusinessType | null = audit.pack_key ? (PACK_BUSINESS_TYPES[audit.pack_key] ?? null) : data.businessType;
    const errors: Record<string, string> = {};
    if (audit.pack_key && data.businessType) errors.businessType = "The audit's industry sets the business type.";
    const saved = answersSaveSchema.safeParse(data.answers);
    if (!saved.success) {
      for (const issue of saved.error.issues) {
        const { field, words } = wordsFor(issue);
        errors[field] ??= words;
      }
    }
    if (done) {
      if (!data.how) errors.how = "Choose how we are talking.";
      if (!data.ownerAgreed) errors.ownerAgreed = CODE_MESSAGES.BA010!;
      if (!data.notHealth) errors.notHealth = CODE_MESSAGES.BA011!;
      if (!audit.pack_key && !data.businessType) errors.businessType = "Choose which of these fits best.";
      const finished = saved.success ? answersFinishSchema(type).safeParse(saved.data) : null;
      for (const issue of finished?.error?.issues ?? []) errors[`answers.${String(issue.path[0])}`] ??= issue.message;
    }
    if (Object.keys(errors).length > 0 || !saved.success) throw invalid(errors);
    const { data: id, error: saveError } = await supabase.rpc("business_audit_interview_save", {
      p_client_id: data.clientId, p_audit_id: data.auditId, p_business_type: orNull(data.businessType),
      p_answers: saved.data as Json, // C360: the parsed answers, never data.answers
      p_how: orNull(data.how), p_owner_agreed: data.ownerAgreed, p_not_health: data.notHealth, p_done: done,
    });
    if (saveError) throw dbFailure(saveError, "save the interview");
    refresh();
    return { ok: true, data: { id: id as number } };
  });
}

/** Save draft: keeps partial answers (each answer checked; nothing required). */
export async function saveInterviewDraft(input: SaveInput): Promise<ActionResult<{ id: number }>> {
  return save(input, false);
}

/** Save and finish: also needs how, both confirmations, the business type when the audit has no industry, and §6.2's required answers. */
export async function finishInterview(input: SaveInput): Promise<ActionResult<{ id: number }>> {
  return save(input, true);
}

/** Clear: deletes the audit's interview while the audit is open. */
export async function clearInterview(input: z.input<typeof ids>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(ids, input);
    const { error } = await supabase.rpc("business_audit_interview_clear", { p_client_id: data.clientId, p_audit_id: data.auditId });
    if (error) throw dbFailure(error, "clear the interview");
    refresh();
    return { ok: true, data: true as const };
  });
}
