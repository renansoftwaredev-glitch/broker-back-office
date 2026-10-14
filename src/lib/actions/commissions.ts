"use server";

import { z } from "zod";
import { MAX_VALUE_CENTS, toCents } from "@/lib/money";
import { PAYOUT_METHODS } from "@/lib/partners/commissions";
import { cleanFigure, typedCents } from "@/lib/proposals/figure";
import { attempt, BEFORE_2200, begin, dbFailure, fail, isDay, recordId } from "./common";
import type { ActionResult } from "./result";

// Partner commissions and payouts (Task 94d; spec §11). Each action calls one money definer, which checks the money power again (42501
// "client not found" for anyone without it, MFA through money_client_ids) and writes the audit row. A percent is typed and sent as basis
// points, an amount as integer cents. The definers' 22023 refusals are sentences for the person and are shown as they come back; any other
// refusal is mapped by dbFailure (PD010, PD011 in CODE_MESSAGES). Nothing here moves money: a payout is a record of one made outside the app.

const failure = (error: { code?: string; message?: string }, what: string) =>
  error.code === "22023" && error.message ? fail(error.message) : dbFailure(error, what);

const ruleSchema = z
  .object({
    client_id: recordId(),
    partner_id: recordId().nullable(), // null: the program rate
    kind: z.enum(["percent", "flat"], { error: "Choose a percent of the fee or a flat amount" }),
    value: z.string().trim(),
  })
  .transform((v, ctx) => {
    if (v.kind === "percent") {
      const bp = toCents(cleanFigure(v.value, "share"));
      if (bp === null || bp < 1 || bp > 10000) ctx.issues.push({ code: "custom", path: ["value"], message: "Enter a percent from 0.01 to 100, like 10 or 12.5", input: v.value });
      return { ...v, rate_bp: bp ?? 0, flat_cents: null };
    }
    const cents = typedCents(v.value);
    if (cents === null || cents < 1 || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", path: ["value"], message: "Enter an amount above zero, like 300 or 300.00", input: v.value });
    return { ...v, rate_bp: null, flat_cents: cents ?? 0 };
  });

/** Sets the program rate, or a partner's own. */
export async function saveCommissionRule(input: z.input<typeof ruleSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(ruleSchema, input);
    const { error } = await supabase.rpc("commission_rule_save", {
      p_client_id: data.client_id,
      p_partner_id: data.partner_id as number, // null: the program rate (the generated types call it a number)
      p_kind: data.kind,
      p_rate_bp: data.rate_bp as number,
      p_flat_cents: data.flat_cents as number,
    });
    if (error) throw failure(error, "save the rate");
    return { ok: true, data: { id: data.client_id } };
  });
}

const partnerSchema = z.object({ client_id: recordId(), partner_id: recordId() });

/** A partner goes back to the program rate. */
export async function clearCommissionRule(input: z.input<typeof partnerSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(partnerSchema, input);
    const { error } = await supabase.rpc("commission_rule_clear", { p_client_id: data.client_id, p_partner_id: data.partner_id });
    if (error) throw failure(error, "remove the partner's rate");
    return { ok: true, data: { id: data.partner_id } };
  });
}

const lineSchema = z.object({ client_id: recordId(), id: recordId(), approve: z.boolean() });

/** Approves a line waiting for approval, or cancels one not yet paid. */
export async function decideCommissionLine(input: z.input<typeof lineSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(lineSchema, input);
    const { error } = await supabase.rpc(data.approve ? "commission_line_approve" : "commission_line_void", { p_client_id: data.client_id, p_line_id: data.id });
    if (error) throw failure(error, data.approve ? "approve the line" : "cancel the line");
    return { ok: true, data: { id: data.id } };
  });
}

const payoutSchema = z.object({
  client_id: recordId(),
  partner_id: recordId(),
  line_ids: z.array(recordId()).min(1, "Choose the lines to pay").max(500),
  total_cents: z.int().min(1).max(MAX_VALUE_CENTS),
  paid_on: z.string().trim().refine(isDay, "Enter the day it was paid").refine((t) => t < "2200-01-01", BEFORE_2200),
  method: z.enum(PAYOUT_METHODS.map(([k]) => k) as [string, ...string[]], { error: "Choose how it was paid" }),
  reference: z
    .string()
    .trim()
    .max(100, "Use at most 100 characters")
    .refine((t) => !/[\u0000-\u001f\u007f]/.test(t), "Use letters, numbers and punctuation only")
    .transform((t) => t || null),
});

/** Records a payout made outside the app: the partner's approved lines, at the total the person saw. */
export async function recordPayout(input: z.input<typeof payoutSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(payoutSchema, input);
    const { data: id, error } = await supabase.rpc("payout_record", {
      p_client_id: data.client_id,
      p_partner_id: data.partner_id,
      p_line_ids: data.line_ids,
      p_total_cents: data.total_cents,
      p_paid_on: data.paid_on,
      p_method: data.method,
      p_reference: data.reference as string, // null: none (the generated types call it a string)
    });
    if (error) throw failure(error, "record the payout");
    return { ok: true, data: { id: id as number } };
  });
}
