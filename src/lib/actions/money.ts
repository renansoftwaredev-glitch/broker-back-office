"use server";

import { z } from "zod";
import { FEE_STATUSES, type MarkFundedSummary } from "@/lib/funding/money";
import { MAX_VALUE_CENTS, toCents } from "@/lib/money";
import { cleanFigure, typedCents } from "@/lib/proposals/figure";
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
// The same, blank is null.
const optionalDollars = z
  .string()
  .trim()
  .transform((t, ctx) => {
    const cents = t === "" ? null : boundedCents(t);
    if (t !== "" && cents === null) ctx.issues.push({ code: "custom", message: AMOUNT, input: t });
    return cents;
  });
// A percent as typed ("9.99" or "10%") to basis points (999, 1000): at most 2 decimals, 0 to 50 (fee_update's range).
const percent = z
  .string()
  .trim()
  .transform((t, ctx) => {
    const bp = toCents(cleanFigure(t, "share"));
    if (bp === null || bp > 5000) ctx.issues.push({ code: "custom", message: "Enter a rate from 0 to 50 percent, like 10 or 9.99", input: t });
    return bp ?? 0;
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
    fee: percent.optional(), // FR59: typed by money holders only; left out, the database uses the client's default
  })
  .refine((v) => !(v.funded > 0 && v.net_disbursed > v.funded), { path: ["net_disbursed"], message: "The net disbursed cannot be more than the funded amount" });

// Marks the deal funded with the lender and the funding figures: the database moves it to Funded and makes the fee line and the
// commission once (a second call with the same figures says "exists"). Without the lender hub there is no lender (null) and no commission
// (PL16). The funded date may be today in the client's zone plus one day of tolerance here; the database holds it to the client's own today.
export async function markFunded(input: {
  opportunity_id: number;
  lender_id: number | null;
  funded_on: string;
  funded: string;
  net_disbursed: string;
  fee?: string;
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
      ...(data.fee === undefined ? {} : { p_fee_bp: data.fee }),
    });
    if (error) throw failure(error, "mark the deal funded");
    return { ok: true, data: summary as MarkFundedSummary };
  });
}

const feeDefaultSchema = z.object({ client_id: recordId(), fee: percent });

// The funding client's default fee rate (FR59), typed in percent: owners and admins with the money power (the database checks both and
// audits every change); 22023 sentences come back as written, CR007 for staff.
export async function setClientFeeDefault(input: { client_id: number; fee: string }): Promise<ActionResult<{ fee_bp: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(feeDefaultSchema, input);
    const { error } = await supabase.rpc("client_fee_default_set", { p_client_id: data.client_id, p_fee_bp: data.fee });
    if (error) throw failure(error, "save the client fee");
    return { ok: true, data: { fee_bp: data.fee } };
  });
}

const feeSchema = z.object({
  fee_id: recordId(),
  rate: percent,
  status: z.enum(FEE_STATUSES, { error: "Choose a status from the list" }),
  invoice_ref: z.string().trim().max(100, "Use 100 characters or fewer"),
  invoiced_on: optionalDay,
  paid_on: optionalDay,
  paid: optionalDollars,
});

// The fee line as the form saves it: the rate, the status (the database refuses a step back), the invoice and the payment.
export async function updateFee(input: {
  fee_id: number;
  rate: string;
  status: string;
  invoice_ref: string;
  invoiced_on: string;
  paid_on: string;
  paid: string;
}): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(feeSchema, input);
    const { error } = await supabase.rpc("fee_update", {
      p_fee_id: data.fee_id,
      p_rate_bp: data.rate,
      p_status: data.status,
      // the generated types cannot say these arguments may be null
      p_invoice_ref: data.invoice_ref as string,
      p_invoiced_on: data.invoiced_on as string,
      p_paid_on: data.paid_on as string,
      p_paid_cents: data.paid as number,
    });
    if (error) throw failure(error, "save the fee line");
    return { ok: true, data: { id: data.fee_id } };
  });
}

const payoutSchema = z.object({ commission_id: recordId(), received: dollars, received_on: day("Enter the day it arrived") });

// The lender's payout: it closes the late-payout task.
export async function recordCommission(input: { commission_id: number; received: string; received_on: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(payoutSchema, input);
    const clientId = await commissionClient(supabase, data.commission_id);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    const { error } = await supabase.rpc("commission_record", { p_commission_id: data.commission_id, p_received_cents: data.received, p_received_on: data.received_on });
    if (error) throw failure(error, "record the payout");
    return { ok: true, data: { id: data.commission_id } };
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
