"use server";

import { z } from "zod";
import { CUSTOMER_ID } from "@/lib/connectors/stripe/spec";
import { BILLING_STATUSES } from "@/lib/hq/flags";
import { toCents } from "@/lib/money";
import { anyDay, attempt, begin, blankText, dbFailure, fail, invalid, isDay, recordId } from "./common";
import type { ActionResult } from "./result";

// The text of each form field, as typed. Money is in dollars here and in cents in the database.
export type BillingInput = {
  client_id: number;
  monthly_fee: string;
  setup_fee: string;
  term_months: string;
  started_on: string;
  went_live_on: string;
  term_ends_on: string;
  // left out for a client linked to a Stripe customer, whose status is Stripe's (Task 25 review I1); ignored then if sent
  billing_status?: string;
  notes: string;
  // the client's onboarding deal in the agency's alert client, by id ("" clears it; left out keeps it), engine Task 29
  onboarding_opportunity_id?: string;
  // Task 25: the client's customer in Trifecta's Stripe account ("" clears it; left out keeps it), and the person who pays, a contact of
  // the agency's alert client, by id ("" clears it; left out keeps it). The subscription and the AI add-on come from Stripe only.
  stripe_customer_id?: string;
  billing_contact_id?: string;
};

// The largest fee is $100 million, so the fees of 900,000 clients still add up to less than Number.MAX_SAFE_INTEGER in the HQ totals.
const MAX_FEE_CENTS = 10_000_000_000;

// Blank is 0.
const fee = z
  .string()
  .trim()
  .transform((text, ctx) => {
    const cents = text === "" ? 0 : toCents(text);
    if (cents === null) ctx.issues.push({ code: "custom", message: "Enter an amount like 497 or 497.50", input: text });
    else if (cents > MAX_FEE_CENTS) ctx.issues.push({ code: "custom", message: "Use an amount up to 100,000,000", input: text });
    return cents ?? 0;
  });

// Blank is null.
const term = z
  .string()
  .trim()
  .transform((text, ctx) => {
    const months = text === "" ? null : /^\d+$/.test(text) ? Number(text) : 0;
    if (months !== null && (months < 1 || months > 120)) ctx.issues.push({ code: "custom", message: "Use whole months from 1 to 120", input: text });
    return months;
  });

// Always sent, so that an input that leaves it out cannot clear the stored notes. Blank is null.
const notes = blankText(2000);

const DEAL = "Choose a deal from the list";
const CONTACT = "Choose a contact from the list";
const CUSTOMER = "Enter the customer ID from Stripe, which starts with cus_";
// A record id typed in a select ("" clears it), or left out.
const pickedId = (message: string) =>
  z
    .string()
    .trim()
    .refine((text) => text === "" || /^[1-9]\d{0,17}$/.test(text), message)
    .transform((text) => (text === "" ? null : Number(text)))
    .optional();

// Zod skips a check on the whole object once a field has failed, so the date-order checks opt in with `when`: every error then shows at
// once. They compare only two real days (a field that failed holds whatever was typed), and only when the input is an object at all.
const isObject = ({ value }: { value: unknown }) => typeof value === "object" && value !== null;
const notBefore = (later: unknown, start: unknown) => !(isDay(later) && isDay(start) && later < start);

const billingSchema = z
  .object({
    client_id: recordId(),
    monthly_fee: fee,
    setup_fee: fee,
    term_months: term,
    started_on: anyDay,
    went_live_on: anyDay,
    term_ends_on: anyDay,
    billing_status: z.enum(BILLING_STATUSES, { error: "Choose a billing status" }).optional(),
    notes,
    onboarding_opportunity_id: pickedId(DEAL),
    stripe_customer_id: z
      .string()
      .trim()
      .refine((text) => text === "" || CUSTOMER_ID.test(text), CUSTOMER)
      .transform((text) => (text === "" ? null : text))
      .optional(),
    billing_contact_id: pickedId(CONTACT),
  })
  .refine((v) => notBefore(v.went_live_on, v.started_on), { path: ["went_live_on"], error: "Go-live cannot be before the start", when: isObject })
  .refine((v) => notBefore(v.term_ends_on, v.started_on), { path: ["term_ends_on"], error: "The term cannot end before it starts", when: isObject });

// Creates or replaces a client's billing record. Row-level security lets only the agency's owners and admins write it: for anyone else
// the database refuses (42501) and the caller sees the access message. The actor is the session's user, never the input.
export async function saveClientBilling(input: BillingInput): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(billingSchema, input);
    // the onboarding deal (Task 29) and the billing contact (Task 25) must be the agency's alert client's
    if (data.onboarding_opportunity_id || data.billing_contact_id) {
      const [client, deal, contact] = await Promise.all([
        supabase.from("clients").select("agencies!clients_agency_id_fkey(alert_client_id)").eq("id", data.client_id).maybeSingle(),
        data.onboarding_opportunity_id ? supabase.from("opportunities").select("client_id").eq("id", data.onboarding_opportunity_id).maybeSingle() : null,
        data.billing_contact_id ? supabase.from("contacts").select("client_id").eq("id", data.billing_contact_id).maybeSingle() : null,
      ]);
      if (client.error) throw dbFailure(client.error, "check the agency's own client");
      if (deal?.error) throw dbFailure(deal.error, "check the onboarding deal");
      if (contact?.error) throw dbFailure(contact.error, "check the billing contact");
      const alert = (client.data?.agencies as { alert_client_id: number | null } | null | undefined)?.alert_client_id ?? null;
      const errors: Record<string, string> = {};
      if (deal && (alert === null || deal.data?.client_id !== alert)) errors.onboarding_opportunity_id = DEAL;
      if (contact && (alert === null || contact.data?.client_id !== alert)) errors.billing_contact_id = CONTACT;
      if (Object.keys(errors).length > 0) throw invalid(errors);
    }
    // Task 25 review I1: a client linked to a Stripe customer has Stripe's billing status (billing_from_stripe); the stored row decides,
    // never the input, so a save never puts back the status the page loaded
    const { data: stored, error: storedError } = await supabase.from("client_billing").select("stripe_customer_id").eq("client_id", data.client_id).maybeSingle();
    if (storedError) throw dbFailure(storedError, "read the billing record");
    const statusFromStripe = Boolean(stored?.stripe_customer_id);
    const { data: saved, error } = await supabase
      .from("client_billing")
      .upsert(
        {
          client_id: data.client_id,
          monthly_fee_cents: data.monthly_fee,
          setup_fee_cents: data.setup_fee,
          term_months: data.term_months,
          started_on: data.started_on,
          went_live_on: data.went_live_on,
          term_ends_on: data.term_ends_on,
          ...(!statusFromStripe && data.billing_status !== undefined && { billing_status: data.billing_status }),
          notes: data.notes,
          ...(data.onboarding_opportunity_id !== undefined && { onboarding_opportunity_id: data.onboarding_opportunity_id }),
          ...(data.stripe_customer_id !== undefined && { stripe_customer_id: data.stripe_customer_id }),
          ...(data.billing_contact_id !== undefined && { billing_contact_id: data.billing_contact_id }),
        },
        { onConflict: "client_id" },
      )
      .select("client_id");
    // the one unique column a member writes here (Task 25)
    if (error?.code === "23505" && data.stripe_customer_id) throw invalid({ stripe_customer_id: "Another client already has this Stripe customer" });
    if (error) throw dbFailure(error, "save the billing record");
    const row = saved?.[0];
    if (!row) throw fail("Client not found.");
    return { ok: true, data: { client_id: row.client_id } };
  });
}
