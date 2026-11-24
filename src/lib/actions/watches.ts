"use server";

import { z } from "zod";
import { MAX_VALUE_CENTS } from "@/lib/money";
import { typedCents } from "@/lib/proposals/figure";
import { attempt, BEFORE_2200, begin, dbFailure, fail, isDay, recordId } from "./common";
import type { ActionResult } from "./result";

// The 120-day watch (funding F-2 spec §8.2, F2-E): what staff found when they asked the lenders. "Nothing found" is any member's
// (watch_nothing_found); "They funded with one of these lenders" makes the deal's fee line, so it is the money grant's (watch_fee_record).
// The functions' 22023 refusals are sentences written for the person, shown as they come back; any other refusal is mapped by dbFailure.
const schema = z.discriminatedUnion("found", [
  z.object({ watch_id: recordId(), found: z.literal("nothing") }),
  z.object({
    watch_id: recordId(),
    found: z.literal("funded"),
    lender_id: recordId("Choose the lender"),
    funded_on: z.string().trim().refine(isDay, "Enter the day they funded").refine((t) => t < "2200-01-01", BEFORE_2200),
    // dollars as typed ("$50,000.00") to integer cents, read from the digits
    amount: z
      .string()
      .trim()
      .transform((t, ctx) => {
        const cents = typedCents(t);
        if (cents === null || cents < 1 || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", message: "Enter the amount funded, like 50000 or 50,000.00", input: t });
        return cents ?? 0;
      }),
  }),
]);

export type WatchFound = { found: "nothing"; watch_id: number } | { found: "funded"; watch_id: number; lender_id: number; funded_on: string; amount: string };

// 'midway': the midway check recorded, the watch stays open; 'already': it was saved before (EN921, M3); 'ended': nothing found at the end;
// 'fee': the fee line is made.
type Recorded = { result: "midway" | "already" | "ended" | "fee" };
export async function recordWatch(input: WatchFound): Promise<ActionResult<Recorded>> {
  return attempt<Recorded>(async () => {
    const { data, supabase } = await begin(schema, input);
    const failure = (error: { code?: string; message?: string }, what: string) => (error.code === "22023" && error.message ? fail(error.message) : dbFailure(error, what));
    if (data.found === "nothing") {
      const { data: result, error } = await supabase.rpc("watch_nothing_found", { p_watch_id: data.watch_id });
      if (error) throw failure(error, "record the check");
      return { ok: true, data: { result: result === "ended" || result === "already" ? result : "midway" } };
    }
    const { error } = await supabase.rpc("watch_fee_record", { p_watch_id: data.watch_id, p_lender_id: data.lender_id, p_funded_on: data.funded_on, p_funded_cents: data.amount });
    if (error) throw failure(error, "record the fee");
    return { ok: true, data: { result: "fee" } };
  });
}
