"use server";

import { z } from "zod";
import { MAX_VALUE_CENTS } from "@/lib/money";
import { typedCents } from "@/lib/proposals/figure";
import { attempt, BEFORE_2200, begin, dbFailure, fail, isDay, recordId } from "./common";
import { askApplication } from "./links";
import type { ActionResult } from "./result";

// Renewals (funding F-2 spec §10.2, F2-F): Confirm the balance on our funding's row (advance_balance_confirm) and Start the renewal
// (renewal_start), each any member's. The functions' 22023 refusals are sentences written for the person, shown as they come back; any other
// refusal is mapped by dbFailure.
const failure = (error: { code?: string; message?: string }, what: string) => (error.code === "22023" && error.message ? fail(error.message) : dbFailure(error, what));

const confirmSchema = z.object({
  advance_id: recordId(),
  // dollars as typed ("$31,590.00") to integer cents, read from the digits; $0 is a paid-off balance
  balance: z
    .string()
    .trim()
    .transform((t, ctx) => {
      const cents = t === "" ? null : typedCents(t);
      if (cents === null || cents < 0 || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", message: "Enter the balance the lender gave you, like 31590 or 31,590.00", input: t });
      return cents ?? 0;
    }),
  as_of: z.string().trim().refine(isDay, "Enter the day of the balance").refine((t) => t < "2200-01-01", BEFORE_2200),
});

export async function confirmBalance(input: { advance_id: number; balance: string; as_of: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(confirmSchema, input);
    const { data: id, error } = await supabase.rpc("advance_balance_confirm", { p_advance_id: data.advance_id, p_balance_cents: data.balance, p_on: data.as_of });
    if (error) throw failure(error, "confirm the balance");
    return { ok: true, data: { id } };
  });
}

// The new deal's id, for the page to open it. F2-H (Must fix 1): renewal_start made the renewal's applicant link; the server issues it now
// (askApplication), so it stays the file's open link. Its result is not the renewal's: with no contact there is no link, and the renewal's
// Send the application makes one later.
export async function startRenewal(input: { opportunity_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ opportunity_id: recordId() }), input);
    const { data: id, error } = await supabase.rpc("renewal_start", { p_opportunity_id: data.opportunity_id });
    if (error) throw failure(error, "start the renewal");
    await askApplication({ opportunity_id: id });
    return { ok: true, data: { id } };
  });
}
