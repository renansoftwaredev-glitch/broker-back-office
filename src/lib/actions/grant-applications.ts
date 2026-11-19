"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { runAssessment } from "@/lib/grants/assess/run";
import { runCheck } from "@/lib/grants/check-service";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { failureCode } from "@/lib/sync/worker";
import { attempt, begin, dbFailure, fail, invalid, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant intelligence Task 20 (spec §9.4, §8; ruling P7): start a grant application for a customer and check it, or withdraw it. Anyone who
// reaches the workspace may (owners and admins on every workspace, staff on the ones they are assigned to: row-level security here, and
// grant_application_start and grant_application_withdraw again). The check saves through grant_check_save, the service role's only, so it
// runs with the service role only after the member's own session started the application; when it fails, it is queued as the
// application's re-check, so the worker runs it again shortly. Each refusal is said in the house words,
// read by its code (SQLSTATE or GR code, fix wave C), never by the message text.

const NOT_FOUND = "This grant workspace was not found. Open Grant customers again.";
const GRANT_NOT_FOUND = "This grant was not found. Open the Grant Finder again.";
const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const ARCHIVED = "This grant workspace is archived. An owner or admin can restore it.";
const WITHDRAWN = "This customer withdrew from this grant, so it cannot be started again.";
const CHECK_FAILED = "The application was started, but its eligibility check could not run. It will run again shortly.";
const CLOSED_NOT_CHECKED = "This grant is closed, so its eligibility is not checked again. The application keeps its last result.";
const CHECK_NOT_RUN = "The application was started, but its eligibility check did not run. Open it under the customer's Applications and choose Check eligibility.";

// The workspace (or the application's workspace) through row-level security, with the grant desk on its client's plan.
async function reachable(supabase: Supabase, table: "grant_workspaces" | "grant_applications", id: number, notFound: string): Promise<number> {
  const { data, error } = await supabase.from(table).select("client_id").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the grant workspace");
  if (!data) throw fail(notFound);
  await requireModule(data.client_id, "grant_desk");
  return data.client_id;
}

const startSchema = z.object({
  workspace_id: recordId(),
  opportunity_id: recordId(),
  prep_days: z.int({ error: "Enter a whole number of days" }).min(1, "Enter at least 1 day").max(365, "Enter at most 365 days").optional(),
});

// Starts the customer's application for a grant (the same grant again opens the one it has) and runs its first check. A closed grant is
// refused (GR006). NEEDS VERIFICATION moves it to "client information needed" and opens one task on the primary contact (spec §9.4).
export async function startApplication(input: z.input<typeof startSchema>): Promise<ActionResult<{ application_id: number; decision: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(startSchema, input);
    const clientId = await reachable(supabase, "grant_workspaces", data.workspace_id, NOT_FOUND);
    const { data: id, error } = await supabase.rpc("grant_application_start", {
      p_workspace_id: data.workspace_id,
      p_opportunity_id: data.opportunity_id,
      p_prep_days: data.prep_days,
    });
    if (error?.code === "GR021") throw fail(GRANT_NOT_FOUND);
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(ARCHIVED);
    if (error?.code === "23505") throw fail(WITHDRAWN);
    if (error) throw dbFailure(error, "start the grant application"); // GR006 reads "This grant is closed."
    const admin = createAdminSupabase();
    let decision: string | null;
    try {
      ({ decision } = await runCheck(admin, id, "manual", userId));
    } catch (cause) {
      // the first check is not a job, so nothing would run it again: queue it as the re-check of this application (review 1, M-6)
      console.error("could not check a grant application", { applicationId: id, code: failureCode(cause) });
      // Task 23a (Task 20 re-review Minor): when the re-check cannot be queued either, nothing runs it, so say how to run it by hand
      let queued = true;
      try {
        await enqueueGrantJob(admin, { kind: "recheck", payload: { application_id: id, trigger: "manual" }, clientId, dedupeKey: `recheck:application:${id}` });
      } catch (queueCause) {
        queued = false;
        console.error("could not queue a grant re-check", { applicationId: id, code: failureCode(queueCause) });
      }
      refresh();
      throw fail(queued ? CHECK_FAILED : CHECK_NOT_RUN);
    }
    if (decision === null) {
      refresh();
      throw fail(CLOSED_NOT_CHECKED); // ruling T23-c: a certainly closed grant is never checked again
    }
    // ruling T31-a: every check saved here is assessed at once. The check stands whatever happens next: an assessment that fails is left to
    // the application's re-check (which assesses too), and the person still sees the check's result
    try {
      await runAssessment(admin, id);
    } catch (cause) {
      console.error("could not assess a grant application", { applicationId: id, code: failureCode(cause) });
      try {
        await enqueueGrantJob(admin, { kind: "recheck", payload: { application_id: id, trigger: "manual" }, clientId, dedupeKey: `recheck:application:${id}` });
      } catch (queueCause) {
        console.error("could not queue a grant re-check", { applicationId: id, code: failureCode(queueCause) });
      }
    }
    refresh();
    return { ok: true, data: { application_id: id, decision } };
  });
}

const withdrawSchema = z.object({ application_id: recordId(), note: requiredText("Say why the customer is withdrawing", 500) });

// Withdraws an application by hand, with the reason (spec §4.5). Withdrawing one already withdrawn changes nothing.
export async function withdrawApplication(input: z.input<typeof withdrawSchema>): Promise<ActionResult<{ application_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(withdrawSchema, input);
    await reachable(supabase, "grant_applications", data.application_id, APPLICATION_NOT_FOUND);
    const { error } = await supabase.rpc("grant_application_withdraw", { p_application_id: data.application_id, p_note: data.note });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error?.code === "GR022") throw invalid({ note: "Say why in up to 500 characters, with no ID or card number." });
    if (error?.code === "22023") throw fail("This application has ended, so it cannot be withdrawn.");
    if (error) throw dbFailure(error, "withdraw the grant application");
    refresh();
    return { ok: true, data: { application_id: data.application_id } };
  });
}
