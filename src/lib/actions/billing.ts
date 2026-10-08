"use server";

import { z } from "zod";
import { BILLING_STATUSES } from "@/lib/hq/flags";
import { toCents } from "@/lib/money";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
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
  billing_status: string;
  notes: string;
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
const notes = z
  .string()
  .trim()
  .max(2000, "Use 2000 characters or fewer")
  .transform((text) => text || null);

// A real calendar day, as the date column reads it (the column has no year 0).
const isDay = (text: unknown): text is string => typeof text === "string" && text >= "0001-01-01" && z.iso.date().safeParse(text).success;
// Blank is null.
const day = z
  .string()
  .trim()
  .refine((text) => text === "" || isDay(text), "Use a date")
  .transform((text) => text || null);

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
    started_on: day,
    went_live_on: day,
    term_ends_on: day,
    billing_status: z.enum(BILLING_STATUSES, { error: "Choose a billing status" }),
    notes,
  })
  .refine((v) => notBefore(v.went_live_on, v.started_on), { path: ["went_live_on"], error: "Go-live cannot be before the start", when: isObject })
  .refine((v) => notBefore(v.term_ends_on, v.started_on), { path: ["term_ends_on"], error: "The term cannot end before it starts", when: isObject });

// Creates or replaces a client's billing record. Row-level security lets only the agency's owners and admins write it: for anyone else
// the database refuses (42501) and the caller sees the access message. The actor is the session's user, never the input.
export async function saveClientBilling(input: BillingInput): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(billingSchema, input);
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
          billing_status: data.billing_status,
          notes: data.notes,
        },
        { onConflict: "client_id" },
      )
      .select("client_id");
    if (error) throw dbFailure(error, "save the billing record");
    const row = saved?.[0];
    if (!row) throw fail("Client not found.");
    return { ok: true, data: { client_id: row.client_id } };
  });
}
