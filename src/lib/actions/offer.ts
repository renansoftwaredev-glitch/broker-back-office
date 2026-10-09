"use server";

import { z } from "zod";
import { offerFormSchema, type OfferFormValues } from "@/lib/proposals/offer";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

// offerFormSchema reads every field first; the checks across fields (lines that add up, text-back wording) run only once every field
// reads, so those errors show after the field errors are fixed.
const saveSchema = z.object({ agency_id: recordId() }).and(offerFormSchema);

// Creates or replaces the agency's plans and prices (spec §7). Row-level security lets only the agency's owners write them, and only with
// updated_by set to themselves: an admin's save is refused (42501) and sees the access message. The actor is the session's user, never
// the input.
export async function saveAgencyOffer(input: { agency_id: number } & OfferFormValues): Promise<ActionResult<{ agency_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(saveSchema, input);
    const { agency_id, plans, guarantee, terms, annual_discount_bp, faq } = data;
    const { data: saved, error } = await supabase
      .from("agency_offer")
      .upsert({ agency_id, plans, guarantee, terms, annual_discount_bp, faq, updated_by: userId }, { onConflict: "agency_id" })
      .select("agency_id");
    if (error) throw dbFailure(error, "save plans and prices");
    const row = saved?.[0];
    if (!row) throw fail("Agency not found.");
    return { ok: true, data: { agency_id: row.agency_id } };
  });
}
