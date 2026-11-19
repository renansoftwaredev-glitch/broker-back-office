"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FunderEventKind, OutcomeDecision, SubmissionChannel } from "@/lib/grants/ops/contract";
import { requireModule } from "@/lib/plans/entitlements";
import {
  attempt, begin, blankText, CODE_MESSAGES, dbFailure, fail, invalid, isDay, optionalDay, optionalDollars, optionalText, recordId, requiredText, timeZone,
  type Supabase,
} from "./common";
import type { ActionResult } from "./result";

// Grant platform Phase 5 (spec §5.6, §5.7, §5.9, §9.9 to §9.12, D5-4, D5-8): the submission the client made in the funder's portal, what the
// funder says after it, the funder's decision and the closeout of an award. Agency staff never submit or certify; they record what the
// client's receipt shows (grant_submission_record: the client's approval in force, the funder's deadline, the stage moved, the "Submit by"
// task done, owners and admins told), each funder update (grant_funder_event_record: a follow-up date becomes a task for the lead; a technical
// rejection sends the application back to ready to submit), the decision from the funder's notice (grant_outcome_record: the stage moved;
// owners, admins and the lead told; owners and admins correct it) and the closeout (grant_closeout_record, owners and admins: the retention
// event dates set). Each refusal is said in the house words, read by its code, never by the message text.

const VERSION_NOT_FOUND = "This version was not found. Open the application again.";
const SUBMISSION_NOT_FOUND = "This submission was not found. Open the application again.";
const APPLICATION_NOT_FOUND = "This grant application was not found. Open the application again.";
const NOT_READY =
  "This application cannot take a submission now. It must be ready to submit; once submitted, a corrected submission names the one it replaces. Open the application again to see its stage.";
const NOT_REJECTABLE =
  "A technical rejection is recorded on the newest submission while the application is submitted. Open the application again to see its stage.";
// P0002 from a follow-up date: its task goes on the workspace's primary contact (as the milestones)
const NO_PRIMARY_CONTACT = "This customer has no primary contact, and the follow-up task goes on that contact. Choose one on the customer's workspace first.";
const NOT_STORED = "This file has not finished uploading. Upload it again, then attach it.";
// stage 2 (T9 M4): a withdrawn version is told so, not given the stage words
const VERSION_WITHDRAWN = "This version was withdrawn. Upload the final file again as a new version, then record the submission on it.";

// The version, submission or application through row-level security, with the grant desk on its client's plan.
async function reachable(
  supabase: Supabase,
  table: "grant_application_versions" | "grant_submissions" | "grant_applications",
  id: number,
  notFound: string,
): Promise<void> {
  const { data, error } = await supabase.from(table).select("client_id").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the grant application");
  if (!data) throw fail(notFound);
  await requireModule(data.client_id, "grant_desk");
}

// The version's status, read only to choose the words of a 22023 refusal.
async function versionStatus(supabase: Supabase, id: number): Promise<string | null> {
  const { data, error } = await supabase.from("grant_application_versions").select("status").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the version");
  return data?.status ?? null;
}

const submissionSchema = z
  .object({
    versionId: recordId(),
    submittedAt: z.iso
      .datetime({ offset: true, error: "Enter when the funder accepted it, as the receipt shows" })
      .refine((at) => Date.parse(at) <= Date.now(), "A submission cannot be in the future. Check the date, time and zone"),
    submittedTz: timeZone,
    submittedByName: requiredText("Enter the name of the client's representative who submitted it", 200), // D5-4: the client submits
    channel: z.enum(["grants_gov", "funder_portal", "email", "mail", "other"] satisfies SubmissionChannel[], { error: "Choose how it was submitted" }),
    confirmationNumber: optionalText(100),
    confirmationDocumentId: recordId("Choose the receipt").nullish(),
    requestedAmount: optionalDollars("250000").refine((cents) => cents === null || cents > 0, "Enter an amount above 0, or leave it blank").optional(),
    supersedesId: recordId("Choose the submission this one replaces").nullish(),
    note: blankText(1000).refine((note) => note === null || note.length >= 10, "Use at least 10 characters").nullish(),
  })
  .refine((v) => v.confirmationNumber != null || v.confirmationDocumentId != null, { error: CODE_MESSAGES.GR508!, path: ["confirmationNumber"] });

// Records the submission the client made (spec §9.9). The application moves to submitted (a corrected resubmission keeps it there), the
// "Submit by" task is done and the owners and admins are told. GR505: no written client approval in force for this version; GR508: neither a
// confirmation number nor a receipt; GR504: a newer version; GR513: INELIGIBLE; GR014: archived; CR020: a sensitive number. A time before the
// client's approval is refused on the field: a person approves before anything is submitted.
export async function recordSubmission(input: z.input<typeof submissionSchema>): Promise<ActionResult<{ submissionId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(submissionSchema, input);
    await reachable(supabase, "grant_application_versions", data.versionId, VERSION_NOT_FOUND);
    const { data: submissionId, error } = await supabase.rpc("grant_submission_record", {
      p: {
        version_id: data.versionId,
        submitted_at: data.submittedAt,
        submitted_tz: data.submittedTz,
        submitted_by_name: data.submittedByName,
        channel: data.channel,
        confirmation_number: data.confirmationNumber ?? null,
        confirmation_document_id: data.confirmationDocumentId ?? null,
        requested_cents: data.requestedAmount ?? null,
        supersedes_id: data.supersedesId ?? null,
        note: data.note ?? null,
      },
    });
    if (error?.code === "42501") throw fail(VERSION_NOT_FOUND);
    if (error?.code === "22008") {
      throw invalid({ submittedAt: "The client approved this version after this time. Enter the time on the receipt; a submission comes after the client's approval" });
    }
    if (error?.code === "23503") throw invalid({ confirmationDocumentId: "Choose one of this customer's grant documents" }); // R1
    if (error?.code === "55000") throw invalid({ confirmationDocumentId: NOT_STORED });
    if (error?.code === "P0002") throw invalid({ supersedesId: "Choose the newest submission of this application to replace" });
    // the schema checked the input: what is left is the version withdrawn or the application's stage
    if (error?.code === "22023") throw fail((await versionStatus(supabase, data.versionId)) === "withdrawn" ? VERSION_WITHDRAWN : NOT_READY);
    if (error) throw dbFailure(error, "record the submission");
    refresh();
    return { ok: true, data: { submissionId } };
  });
}

const eventSchema = z.object({
  submissionId: recordId(),
  kind: z.enum(
    ["received", "validated", "rejected_technical", "under_review", "information_requested", "interview_or_site_visit", "other"] satisfies FunderEventKind[],
    { error: "Choose what the funder said" },
  ),
  occurredAt: z.iso.datetime({ offset: true, error: "Enter when the funder said it" })
    .refine((at) => Date.parse(at) <= Date.now(), "A funder update cannot be in the future. Check the date, time and zone"),
  occurredTz: timeZone, // the follow-up task's zone too
  channel: z.enum(["portal", "email", "letter", "phone", "meeting"], { error: "Choose how the funder said it" }),
  summary: optionalText(1000),
  documentId: recordId("Choose the saved message").nullish(),
  followUpDueAt: z.iso.datetime({ offset: true, error: "Enter the follow-up date and time" }).nullish(),
});

// Records a funder update on a submission (spec §9.10). A follow-up date makes a follow-up task for the lead, who is told; a technical
// rejection of the newest submission sends the application back to ready to submit so the client can fix it and submit again. GR014:
// archived; CR020: a sensitive number in the summary; GR519: a follow-up date before the submission, said on the field.
export async function recordFunderEvent(input: z.input<typeof eventSchema>): Promise<ActionResult<{ eventId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(eventSchema, input);
    await reachable(supabase, "grant_submissions", data.submissionId, SUBMISSION_NOT_FOUND);
    const { data: eventId, error } = await supabase.rpc("grant_funder_event_record", {
      p: {
        submission_id: data.submissionId,
        kind: data.kind,
        occurred_at: data.occurredAt,
        occurred_tz: data.occurredTz,
        channel: data.channel,
        summary: data.summary ?? null,
        document_id: data.documentId ?? null,
        follow_up_due_at: data.followUpDueAt ?? null,
      },
    });
    if (error?.code === "42501") throw fail(SUBMISSION_NOT_FOUND);
    if (error?.code === "23503") throw invalid({ documentId: "Choose one of this customer's grant documents" }); // R1
    if (error?.code === "55000") throw invalid({ documentId: NOT_STORED });
    if (error?.code === "P0002") throw fail(NO_PRIMARY_CONTACT);
    if (error?.code === "GR519") throw invalid({ followUpDueAt: CODE_MESSAGES.GR519! });
    if (error?.code === "22023") throw fail(NOT_REJECTABLE); // the schema checked the input
    if (error) throw dbFailure(error, "record the funder update");
    refresh();
    return { ok: true, data: { eventId } };
  });
}

const NOT_DECIDABLE =
  "This decision cannot be recorded now. A decision is recorded once, on the newest submission of a submitted application; after that an owner or admin corrects it, and a closed-out award stays an award. Open the application again.";
const CHOOSE_GRANT_DOCUMENT = "Choose one of this customer's grant documents.";
const IN_THE_FUTURE = "A date cannot be in the future. Check the date on the notice";
const day = (message: string) => z.string().trim().refine(isDay, message);
const note = blankText(1000).refine((text) => text === null || text.length >= 10, "Use at least 10 characters").nullish();

const outcomeSchema = z
  .object({
    submissionId: recordId(),
    decision: z.enum(["awarded", "declined", "withdrawn"] satisfies OutcomeDecision[], { error: "Choose what the funder decided" }),
    decidedOn: day("Enter the date on the funder's notice"),
    noticeDocumentId: recordId("Choose the funder's notice").nullish(),
    amountAwarded: optionalDollars("150000").optional(),
    awardNumber: optionalText(100),
    periodStart: optionalDay.optional(),
    periodEnd: optionalDay.optional(),
    matchRequired: optionalDollars("25000").optional(),
    feedbackSummary: optionalText(4000), // staff's words, never sent to a model (D5-8)
    feedbackScoreText: optionalText(100), // as the funder wrote it; never turned into a number
    feedbackDocumentId: recordId("Choose the reviewer comments").nullish(),
    supersedesId: recordId("Choose the decision this one corrects").nullish(),
    correctionNote: note,
  })
  .refine((v) => v.decision === "withdrawn" || v.noticeDocumentId != null, { error: CODE_MESSAGES.GR510!, path: ["noticeDocumentId"] })
  .refine((v) => v.decision !== "awarded" || (v.amountAwarded ?? 0) > 0, { error: CODE_MESSAGES.GR511!, path: ["amountAwarded"] })
  .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, { error: "The award period ends before it starts", path: ["periodEnd"] })
  .refine((v) => v.supersedesId == null || v.correctionNote != null, { error: "Say why the decision is corrected", path: ["correctionNote"] });

// Records the funder's decision from its notice (spec §9.11), or an owner's or admin's correction of it (a new row naming the one it
// corrects). The application moves to the decision's stage and the owners, admins and lead are told. GR510: no notice for an award or a
// decline; GR511: no amount above 0 for an award; GR509: not submitted; GR004: a correction by staff; GR014: archived; CR020: a sensitive number.
export async function recordOutcome(input: z.input<typeof outcomeSchema>): Promise<ActionResult<{ outcomeId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(outcomeSchema, input);
    await reachable(supabase, "grant_submissions", data.submissionId, SUBMISSION_NOT_FOUND);
    const awarded = data.decision === "awarded";
    const { data: outcomeId, error } = await supabase.rpc("grant_outcome_record", {
      p: {
        submission_id: data.submissionId,
        decision: data.decision,
        decided_on: data.decidedOn,
        notice_document_id: data.noticeDocumentId ?? null,
        amount_awarded_cents: awarded ? (data.amountAwarded ?? null) : null,
        award_number: data.awardNumber ?? null,
        period_start: data.periodStart ?? null,
        period_end: data.periodEnd ?? null,
        match_required_cents: data.matchRequired ?? null,
        feedback_summary: data.feedbackSummary ?? null,
        feedback_score_text: data.feedbackScoreText ?? null,
        feedback_document_id: data.feedbackDocumentId ?? null,
        supersedes_id: data.supersedesId ?? null,
        correction_note: data.correctionNote ?? null,
      },
    });
    if (error?.code === "42501") throw fail(SUBMISSION_NOT_FOUND);
    if (error?.code === "22008") throw invalid({ decidedOn: IN_THE_FUTURE });
    if (error?.code === "23503") throw fail(CHOOSE_GRANT_DOCUMENT); // R1: the notice or the reviewer comments
    if (error?.code === "55000") throw fail(NOT_STORED);
    if (error?.code === "P0002") throw invalid({ supersedesId: "Choose the current decision of this application to correct" });
    if (error?.code === "22023") throw fail(NOT_DECIDABLE); // the schema checked the input
    if (error) throw dbFailure(error, "record the decision");
    refresh();
    return { ok: true, data: { outcomeId } };
  });
}

const closeoutSchema = z
  .object({
    applicationId: recordId(),
    finalReportOn: optionalDay.optional(),
    closedOutOn: optionalDay.optional(),
    closeoutDocumentId: recordId("Choose the funder's closeout letter").nullish(),
    note,
  })
  .refine((v) => v.finalReportOn || v.closedOutOn, { error: "Enter the final financial report date or the closeout date", path: ["finalReportOn"] });

// Records the closeout of an award (spec §9.12), owners and admins only: each date given becomes the event date of the application's
// retention rules for it, so the keep-until dates are recomputed. A later record fills in the other date. GR517: no award recorded; GR004:
// staff; GR014: archived; CR020: a sensitive number in the note.
export async function recordCloseout(input: z.input<typeof closeoutSchema>): Promise<ActionResult<{ closeoutId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(closeoutSchema, input);
    await reachable(supabase, "grant_applications", data.applicationId, APPLICATION_NOT_FOUND);
    const { data: closeoutId, error } = await supabase.rpc("grant_closeout_record", {
      p: {
        application_id: data.applicationId,
        final_report_on: data.finalReportOn ?? null,
        closed_out_on: data.closedOutOn ?? null,
        closeout_document_id: data.closeoutDocumentId ?? null,
        note: data.note ?? null,
      },
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error?.code === "22008") throw fail("A closeout date cannot be in the future. Check the dates.");
    if (error?.code === "23503") throw invalid({ closeoutDocumentId: "Choose one of this customer's grant documents" }); // R1
    if (error?.code === "55000") throw invalid({ closeoutDocumentId: NOT_STORED });
    if (error) throw dbFailure(error, "record the closeout");
    refresh();
    return { ok: true, data: { closeoutId } };
  });
}
