"use server";

import { z } from "zod";
import { type MarkFundedSummary, MONEY_WORDS } from "@/lib/funding/money";
import { MAX_VALUE_CENTS } from "@/lib/money";
import { typedCents } from "@/lib/proposals/figure";
import { moduleOn, requireModule } from "@/lib/plans/entitlements";
import { addDays, localDate } from "@/lib/time";
import { attempt, BEFORE_2200, begin, dbFailure, fail, invalid, isDay, optionalDay, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Mark funded and the deal's money (Funding Task 27, spec §9.1, §9.2). Each action calls one database function: deal_mark_funded for
// anyone who reaches the client, the four money definers for holders of the money power (FR49: members never write deal_fees or
// commissions directly). Amounts are typed in dollars and sent as integer cents; a rate is typed in percent and sent as basis points. The
// functions' 22023 refusals are sentences written for the person, so they are shown as they come back (carry 1); any other refusal is
// mapped by dbFailure. The commission actions need the lender hub on the client's plan (plans spec §9.4: requireModule, PL001); the fee
// actions stay on the funding pack. Mark funded is core on the funding pack (ruling PL16): only its lender, and with it the commission,
// needs the lender hub.

// Dollars as typed ("$50,000.00") to integer cents, read from the digits (no float drift): at most 2 decimals, above zero.
const AMOUNT = "Enter an amount above zero, like 50000 or 50,000.00";
const boundedCents = (t: string) => {
  const cents = typedCents(t);
  return cents !== null && cents >= 1 && cents <= MAX_VALUE_CENTS ? cents : null;
};
const dollars = z
  .string()
  .trim()
  .transform((t, ctx) => {
    const cents = boundedCents(t);
    if (cents === null) ctx.issues.push({ code: "custom", message: AMOUNT, input: t });
    return cents ?? 0;
  });
const day = (message: string) => z.string().trim().refine(isDay, message).refine((t) => t < "2200-01-01", BEFORE_2200);

const failure = (error: { code?: string; message?: string }, what: string) =>
  error.code === "22023" && error.message ? fail(error.message) : dbFailure(error, what);

// The commission's client, or null when the caller cannot see it (no money power, or the plan hides it): the money definer then refuses it.
async function commissionClient(supabase: Supabase, id: number): Promise<number | null> {
  const { data, error } = await supabase.from("commissions").select("client_id").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "check the commission");
  return data?.client_id ?? null;
}

const markSchema = z
  .object({
    opportunity_id: recordId(),
    lender_id: recordId("Choose the lender").nullable(), // null: no lender, for a client without the lender hub (PL16)
    funded_on: day("Enter the funded date"),
    funded: dollars,
    net_disbursed: dollars,
  })
  .refine((v) => !(v.funded > 0 && v.net_disbursed > v.funded), { path: ["net_disbursed"], message: `${MONEY_WORDS.net} cannot be more than the funded amount` });

// Marks the deal funded with the lender and the funding figures: the database moves it to Funded and makes the fee line and the
// commission once (a second call with the same figures says "exists"). The fee line is the fee the client's consent names, never a typed
// or default rate (FX-0: C397, C398); with none named there is no fee line. Without the lender hub there is no lender (null) and no commission
// (PL16). The funded date may be today in the client's zone plus one day of tolerance here; the database holds it to the client's own today.
export async function markFunded(input: {
  opportunity_id: number;
  lender_id: number | null;
  funded_on: string;
  funded: string;
  net_disbursed: string;
}): Promise<ActionResult<MarkFundedSummary>> {
  return attempt(async () => {
    const { data, supabase } = await begin(markSchema, input);
    const { data: deal, error: dealError } = await supabase.from("opportunities").select("client_id, clients(timezone)").eq("id", data.opportunity_id).maybeSingle();
    if (dealError) throw dbFailure(dealError, "check the deal");
    // a lender is the lender hub's; with the hub on one must be chosen
    if (deal && data.lender_id !== null) await requireModule(deal.client_id, "lender_hub");
    else if (deal && (await moduleOn(deal.client_id, "lender_hub"))) throw invalid({ lender_id: "Choose the lender" });
    // no row: a deal the caller cannot see goes on to the function, which refuses it as any other (no oracle)
    const timeZone = deal?.clients?.timezone;
    if (timeZone && data.funded_on > addDays(localDate(new Date(), timeZone), 1)) throw invalid({ funded_on: "Use today or an earlier date" });
    const { data: summary, error } = await supabase.rpc("deal_mark_funded", {
      p_opportunity_id: data.opportunity_id,
      p_lender_id: data.lender_id as number, // the generated types cannot say it may be null
      p_funded_on: data.funded_on,
      p_funded_cents: data.funded,
      p_net_disbursed_cents: data.net_disbursed,
    });
    if (error) throw failure(error, "mark the deal funded");
    return { ok: true, data: summary as MarkFundedSummary };
  });
}

// ---------------------------------------------------------------- F2-A: the funding fee line, one path (spec §5.2 (e), (f))

// A day typed on a fee form is the client's today or earlier, on the fee line's client's calendar: no day of tolerance (EN895), as the
// payment functions refuse a day not come yet too. No row: a line the caller cannot see goes on to the function, which refuses it as any
// other (no oracle).
async function feeDays(supabase: Supabase, feeId: number, days: Record<string, string | null>) {
  const { data: fee, error } = await supabase.from("deal_fees").select("client_id, clients(timezone)").eq("id", feeId).maybeSingle();
  if (error) throw dbFailure(error, "check the fee line");
  const timeZone = fee?.clients?.timezone;
  if (!timeZone) return;
  const latest = localDate(new Date(), timeZone);
  const late = Object.entries(days).filter(([, day]) => day !== null && day > latest);
  if (late.length > 0) throw invalid(Object.fromEntries(late.map(([key]) => [key, "Use today or an earlier date"])));
}

const billSchema = z.object({ fee_id: recordId(), invoiced_on: day("Enter the day you billed it"), invoice_ref: z.string().trim().max(100, "Use 100 characters or fewer") });

// Record the bill you sent: the line Billed on its day, with the FastAppPros reference (optional). Nothing is paid yet on a line to bill,
// and fee_update never lowers what was paid.
export async function recordFeeBill(input: { fee_id: number; invoiced_on: string; invoice_ref: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(billSchema, input);
    await feeDays(supabase, data.fee_id, { invoiced_on: data.invoiced_on });
    const { error } = await supabase.rpc("fee_update", {
      p_fee_id: data.fee_id,
      // the generated types cannot say these arguments may be null: no rate (the agreed one, FX-0), nothing paid
      p_rate_bp: null as unknown as number,
      p_status: "invoiced",
      p_invoice_ref: data.invoice_ref,
      p_invoiced_on: data.invoiced_on,
      p_paid_on: null as unknown as string,
      p_paid_cents: null as unknown as number,
    });
    if (error) throw failure(error, "record the bill");
    return { ok: true, data: { id: data.fee_id } };
  });
}

const paidSchema = z.object({ fee_id: recordId(), amount: dollars, paid_on: day("Enter the day the client paid"), without_late: z.boolean() });
export type FeePaid = { saved: false; late_cents: number } | { saved: true; status: string; owed_cents: number };

// Mark paid: "Amount paid now" on the day the client paid, added to the total in the database (fee_payment_add, under the line's lock). While
// a late fee as of that day is not added, nothing is saved and the late fee comes back for the form's warning; `without_late` is "Save
// without it".
export async function markFeePaid(input: { fee_id: number; amount: string; paid_on: string; without_late: boolean }): Promise<ActionResult<FeePaid>> {
  return attempt(async () => {
    const { data, supabase } = await begin(paidSchema, input);
    await feeDays(supabase, data.fee_id, { paid_on: data.paid_on });
    const { data: paid, error } = await supabase.rpc("fee_payment_add", { p_fee_id: data.fee_id, p_cents: data.amount, p_on: data.paid_on, p_without_late: data.without_late });
    if (error) throw failure(error, "save the payment");
    return { ok: true, data: paid as FeePaid };
  });
}

const lateSchema = z.object({ fee_id: recordId(), on: optionalDay });

// Add the late fee: the late fee so far as of `on` (the typed "Paid on" from Mark paid's warning), else as of the client's today.
export async function addLateFee(input: { fee_id: number; on: string }): Promise<ActionResult<{ late_fee_cents: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(lateSchema, input);
    await feeDays(supabase, data.fee_id, { on: data.on });
    const { data: cents, error } = await supabase.rpc("fee_late_add", { p_fee_id: data.fee_id, p_on: data.on as string });
    if (error) throw failure(error, "add the late fee");
    return { ok: true, data: { late_fee_cents: cents } };
  });
}

// The total paid so far as typed: $0 is a total too (a payment recorded by mistake).
const total = z
  .string()
  .trim()
  .transform((t, ctx) => {
    const cents = typedCents(t);
    if (cents === null || cents < 0 || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", message: "Enter the total paid so far, like 6000 or 0", input: t });
    return cents ?? 0;
  });
const correctSchema = z.object({ fee_id: recordId(), total, paid_on: day("Enter the day it was paid"), reason: requiredText("Say why the payment is corrected", 500) });

// Correct the payment (owners and admins): the total paid so far and its day again, with the reason for the activity.
export async function correctFeePayment(input: { fee_id: number; total: string; paid_on: string; reason: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(correctSchema, input);
    await feeDays(supabase, data.fee_id, { paid_on: data.paid_on });
    const { error } = await supabase.rpc("fee_payment_correct", { p_fee_id: data.fee_id, p_cents: data.total, p_on: data.paid_on, p_reason: data.reason });
    if (error) throw failure(error, "correct the payment");
    return { ok: true, data: { id: data.fee_id } };
  });
}

const voidSchema = z.object({ fee_id: recordId(), reason: requiredText("Say why the fee is void", 500) });

// Void this fee (owners and admins), with the reason for the activity.
export async function voidFee(input: { fee_id: number; reason: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(voidSchema, input);
    const { error } = await supabase.rpc("fee_void", { p_fee_id: data.fee_id, p_reason: data.reason });
    if (error) throw failure(error, "void the fee");
    return { ok: true, data: { id: data.fee_id } };
  });
}

const payoutSchema = z.object({ commission_id: recordId(), received: dollars, received_on: day("Enter the day it arrived") });

// The lender's payout, the total received so far: it closes the late-payout task once that reaches the expected amount (F2-3).
export async function recordCommission(input: { commission_id: number; received: string; received_on: string }): Promise<ActionResult<{ id: number; received_cents: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(payoutSchema, input);
    const clientId = await commissionClient(supabase, data.commission_id);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    const { error } = await supabase.rpc("commission_record", { p_commission_id: data.commission_id, p_received_cents: data.received, p_received_on: data.received_on });
    if (error) throw failure(error, "record the payout");
    return { ok: true, data: { id: data.commission_id, received_cents: data.received } };
  });
}

const clawbackSchema = z.object({ commission_id: recordId(), amount: dollars, on: day("Enter the day"), reason: requiredText("Enter the reason", 500) });

// A commission taken back by the lender, with its reason (at most what was received).
export async function recordClawback(input: { commission_id: number; amount: string; on: string; reason: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(clawbackSchema, input);
    const clientId = await commissionClient(supabase, data.commission_id);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    const { error } = await supabase.rpc("commission_clawback", { p_commission_id: data.commission_id, p_cents: data.amount, p_on: data.on, p_reason: data.reason });
    if (error) throw failure(error, "record the clawback");
    return { ok: true, data: { id: data.commission_id } };
  });
}

const returnedSchema = z.object({ commission_id: recordId(), amount: dollars, on: day("Enter the day") });

// A clawback the lender paid back after the client repaid (at most what was clawed back).
export async function recordReturned(input: { commission_id: number; amount: string; on: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(returnedSchema, input);
    const clientId = await commissionClient(supabase, data.commission_id);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    const { error } = await supabase.rpc("commission_returned", { p_commission_id: data.commission_id, p_cents: data.amount, p_on: data.on });
    if (error) throw failure(error, "record the return");
    return { ok: true, data: { id: data.commission_id } };
  });
}
