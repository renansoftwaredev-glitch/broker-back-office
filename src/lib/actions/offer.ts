"use server";

import { z } from "zod";
import { MODULES } from "@/lib/proposals/modules";
import { addonPriceProblems, offerFormSchema, offerSaveProblems, tierNameProblems, type OfferFormValues } from "@/lib/proposals/offer";
import { attempt, begin, dbFailure, fail, invalid, recordId } from "./common";
import type { ActionResult } from "./result";

// offerFormSchema reads every field first, and it is the trust boundary for the numbers: a price or setup fee is whole cents from 0, a cap a
// whole number from 0 (blank is no cap, saved as null), so an owner calling the action directly is held to the same rules as the form. The
// checks across fields (lines that add up, text-back wording) run only once every field reads, so those errors show after the field
// errors are fixed. The save checks (a live module sold on a line must be included; an AI module has no monthly add-on price; each tier has its
// own name) run last, and only at save time, so a stored row that breaks one still reads.
const saveSchema = z.object({ agency_id: recordId() }).and(offerFormSchema);

// Creates or replaces the agency's plans and prices (spec §7). Row-level security lets only the agency's owners write them, and only with
// updated_by set to themselves: an admin's save is refused (42501) and sees the access message. The actor is the session's user, never
// the input.
export async function saveAgencyOffer(input: { agency_id: number } & OfferFormValues): Promise<ActionResult<{ agency_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(saveSchema, input);
    const { agency_id, plans, guarantee, terms, annual_discount_bp, faq, addons } = data;
    const problems = [...offerSaveProblems(data, MODULES), ...addonPriceProblems(data), ...tierNameProblems(data)];
    if (problems.length > 0) {
      const fieldErrors: Record<string, string> = {};
      for (const { path, message } of problems) fieldErrors[path.join(".")] ??= message;
      throw invalid(fieldErrors);
    }
    const { data: saved, error } = await supabase
      .from("agency_offer")
      .upsert({ agency_id, plans, guarantee, terms, annual_discount_bp, faq, addons, updated_by: userId }, { onConflict: "agency_id" })
      .select("agency_id");
    if (error) throw dbFailure(error, "save plans and prices");
    const row = saved?.[0];
    if (!row) throw fail("Agency not found.");
    return { ok: true, data: { agency_id: row.agency_id } };
  });
}
