"use server";

import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { keepGoogleReply, postReply, replyProblem } from "@/lib/connectors/google/gbp";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, fail, recordId, requireClientAdmin } from "./common";
import type { ActionResult } from "./result";

// Google Business Profile reviews (engine Task 31). A reply is posted by an owner or admin: requireClientAdmin first, with the member's own
// session; only then the service role, through scopedDb, for the client's Google token, the one reply call and the write (EF13; this file
// is on the admin-client allow-list). The switch that lets workflows post replies is the owner's (EN171), through the member's session.

const replySchema = z.object({
  review_id: recordId("Choose a review"),
  text: z.string("Write the reply first").superRefine((text, ctx) => {
    const problem = replyProblem(text);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  }),
});

const LOST = "Not sure it was posted: check Google before trying again";
// Google's answer in words; the code is logged with ids only
function replyFailed(error: unknown, clientId: number): never {
  const code = error instanceof ProviderError ? error.code : "UNEXPECTED";
  console.error("reviews: reply not posted", { code, clientId });
  if (code === "GBP_REPLY_UNKNOWN") throw fail(LOST);
  if (code === "GBP_WAITING_APPROVAL") throw fail("Google has not approved this app's Business Profile access yet, so nothing was posted.");
  if (code === "GBP_FORBIDDEN") throw fail("Google refused: the connected Google account does not manage this location. Nothing was posted.");
  if (code === "GBP_NOT_FOUND") throw fail("Google no longer has this review. Nothing was posted.");
  if (code === "GBP_HTTP_429") throw fail("Google asked to slow down, so nothing was posted. Try again in a minute.");
  if (/^GOOGLE_|^GBP_SCOPE_MISSING$|^GBP_HTTP_401$/.test(code)) throw fail("Connect Business Profile again in Connection settings, then try again. Nothing was posted.");
  if (error instanceof ProviderError && !error.reached) throw fail("Google did not answer, so nothing was posted. Try again.");
  throw fail(LOST);
}

/**
 * Posts an owner's or admin's reply to a review that has none, here or on Google (the review is read first; a reply already there is kept
 * and the post refused), with one reply call (a lost answer is checked on Google and sent again only when the reply is not there, gbp.ts),
 * then saves it with Google's moderation state and audits it with the member (review.replied).
 */
export async function replyToReview(input: { review_id: number; text: string }): Promise<ActionResult<{ state: string | null }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(replySchema, input);
    const { data: review, error } = await supabase.from("reviews").select("id, client_id, review_ref, reply_text").eq("id", data.review_id).maybeSingle();
    if (error) throw dbFailure(error, "read the review");
    if (!review) throw fail("Review not found. It may have been removed after 30 days.");
    await requireClientAdmin(supabase, userId, review.client_id);
    if (review.reply_text) throw fail("This review already has a reply.");
    const text = data.text.trim();
    const db = scopedDb(createAdminSupabase(), review.client_id);
    let outcome: Awaited<ReturnType<typeof postReply>>;
    try {
      outcome = await postReply(db, review.review_ref, text);
    } catch (failure) {
      return replyFailed(failure, review.client_id);
    }
    // a reply written on Google since the last check is never replaced (fix round 1, M5): it is kept here, and nothing is posted
    if (!outcome.posted) {
      try {
        await keepGoogleReply(db, review.id, outcome.existing);
      } catch (failure) {
        console.error("reviews: a reply from Google was not kept", { code: (failure as { code?: string }).code ?? "UNEXPECTED", clientId: review.client_id });
      }
      throw fail("This review already has a reply on Google. It shows here now.");
    }
    const state = outcome.state;
    const saved = await db.rpc("review_replied", { p_review_id: review.id, p_text: text, p_state: state as string, p_actor: userId });
    if (saved.error) {
      console.error("reviews: a posted reply was not saved", { code: saved.error.code, clientId: review.client_id });
      throw fail("The reply was posted on Google, but it could not be saved here. It shows after the next check, within 30 minutes.");
    }
    return { ok: true, data: { state } };
  });
}

const switchSchema = z.object({ client_id: recordId("Choose a client"), on: z.boolean("Choose on or off") });

/** "Let workflows post review replies" (EN171): the client's owner only, after MFA; audited with who and when. */
export async function setReviewAutoReply(input: { client_id: number; on: boolean }): Promise<ActionResult<{ on: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(switchSchema, input);
    const { error } = await supabase.rpc("review_auto_reply_set", { p_client_id: data.client_id, p_on: data.on });
    if (error?.code === "CR007") throw fail("Only the owner can change this.");
    if (error) throw dbFailure(error, "change the review reply switch");
    return { ok: true, data: { on: data.on } };
  });
}
