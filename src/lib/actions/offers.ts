"use server";

import { z } from "zod";
import { requireFundingClient } from "@/lib/data/lenders";
import { claimProblems } from "@/lib/funding/claims";
import { CHOICE_FIRST, DECISION_STATUSES, DECLINE_CODES, NO_DISCLOSURE_CHOICES, OFFER_WORDS, STIP_SET_STATUSES } from "@/lib/funding/offers";
import { statusWords } from "@/lib/funding/submissions";
import { LINK_COPY, queueClientMessage, type TemplateKey } from "@/lib/funding/templates";
import { DOCS_REMINDER_DAYS, LINK_EXPIRY_DAYS } from "@/lib/funding/thresholds";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { DAY_MS } from "@/lib/time";
import { issueDocumentLink } from "@/lib/vault/link";
import { ActionError, attempt, begin, blankText, dbFailure, fail, invalid, optionalDay, optionalDollars, optionalWhole, recordId, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// The lender's answers on a funding deal (Funding Task 25, spec §5.6): the status of a sent submission, its stips (conditions), and its
// offers with the disclosure gate. The database decides each rule (submission_set_status, offer_publish, stip_ask_client and the guards);
// these check the input, the pack and what the client will read, and say every refusal in words. A link made here (when the deal has no
// open link) leaves once, in the result's `link`; only its hash is stored (FC44), and only the server issues it (Ruling EN153). The message to the client is a task (queueClientMessage).
// Each needs the lender hub on the client's plan (plans spec §9.4: requireModule, PL001); a row the plan hides reads as not found.

const PACK_ONLY = "Lender submissions are for deals of clients on the funding pack.";

async function submissionOf(supabase: Supabase, id: number) {
  const { data, error } = await supabase.from("submissions").select("client_id, opportunity_id, status").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "check the submission");
  if (!data) throw fail("Submission not found.");
  await requireFundingClient(supabase, data.client_id, PACK_ONLY);
  return data;
}

// A database refusal raised with one of these texts is said as is; any other 22023 gets `otherwise`.
const said = (error: { code?: string; message?: string }, plain: readonly string[], otherwise: string, what: string) =>
  error.code === "22023" ? fail(plain.includes(error.message ?? "") ? error.message! : otherwise) : dbFailure(error, what);

// The message task for the client (queueClientMessage). The thing itself is already done, so a failed task never undoes it: with a new
// link (whose path exists only in this result) the result keeps the link and says the task is missing (`unsent`); without one, the
// failure says so (carry 9).
type Shown = ActionResult<{ link: string | null; unsent: string | null }>;
async function queued(supabase: Supabase, link: string | null, message: Parameters<typeof queueClientMessage>[1]): Promise<Shown> {
  try {
    await queueClientMessage(supabase, message);
  } catch (error) {
    if (!(error instanceof ActionError)) throw error;
    if (link === null) throw fail(OFFER_WORDS.unsent);
    return { ok: true, data: { link, unsent: OFFER_WORDS.unsent } };
  }
  return { ok: true, data: { link, unsent: null } };
}

const linkExpiry = () => new Date(Date.now() + LINK_EXPIRY_DAYS * DAY_MS).toISOString();
// The path of the link the database just made (its id; null when it used the deal's open link), with the token the server issues (EN153).
// When it cannot be issued the link is turned off and `off` is said: what happened and how to recover (EN154).
async function newLinkPath(clientId: number, linkId: number | null, expiresAt: string, off: string): Promise<string | null> {
  if (linkId === null) return null;
  const path = await issueDocumentLink(scopedDb(createAdminSupabase(), clientId), linkId, expiresAt);
  if (path === null) throw fail(off);
  return path;
}

// ---------------------------------------------------------------- the lender's answer

const statusSchema = z
  .object({
    submission_id: recordId(),
    status: z.enum(DECISION_STATUSES, { error: "Choose the lender's answer" }),
    decline_code: z.enum(DECLINE_CODES, { error: "Choose why the lender declined" }).nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.status === "declined" && v.decline_code === null) ctx.addIssue({ code: "custom", path: ["decline_code"], message: "Choose why the lender declined" });
  });

// Records the lender's answer on a sent submission. A decline carries its reason code; accepted needs the client's choice on their link
// first (FR47); the moves the database refuses are said in status words.
export async function setSubmissionStatus(input: {
  submission_id: number;
  status: (typeof DECISION_STATUSES)[number];
  decline_code: (typeof DECLINE_CODES)[number] | null;
}): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(statusSchema, input);
    const sub = await submissionOf(supabase, data.submission_id);
    await requireModule(sub.client_id, "lender_hub");
    const { error } = await supabase.rpc("submission_set_status", {
      p_submission_id: data.submission_id,
      p_status: data.status,
      p_decline_code: (data.status === "declined" ? data.decline_code : null) as string, // the generated type cannot say null
    });
    if (error?.code === "22023") throw fail(error.message === CHOICE_FIRST ? CHOICE_FIRST : `This submission cannot go from ${statusWords(sub.status)} to ${statusWords(data.status)}.`);
    if (error) throw dbFailure(error, "save the answer");
    return { ok: true, data: { id: data.submission_id } };
  });
}

// ---------------------------------------------------------------- stips

const stipSchema = z.object({
  submission_id: recordId(),
  id: recordId().optional(),
  title: requiredText("Enter what the lender asks for"),
  due_on: optionalDay,
  status: z.enum(STIP_SET_STATUSES, { error: "Choose a status from the list" }).optional(),
});

// Adds a stip to a sent submission, or saves one (by id): its title, due date and, by hand, its status.
export async function saveStip(input: { submission_id: number; id?: number; title: string; due_on: string; status?: (typeof STIP_SET_STATUSES)[number] }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(stipSchema, input);
    const sub = await submissionOf(supabase, data.submission_id);
    await requireModule(sub.client_id, "lender_hub");
    const fields = { title: data.title, due_on: data.due_on, ...(data.status ? { status: data.status } : {}) };
    const { data: rows, error } =
      data.id === undefined
        ? await supabase.from("submission_stips").insert({ client_id: sub.client_id, submission_id: data.submission_id, ...fields }).select("id")
        : await supabase.from("submission_stips").update(fields).eq("id", data.id).eq("submission_id", data.submission_id).select("id");
    return writtenId(rows, error, "save the condition", "Condition not found.");
  });
}

// Deletes a stip while its request is only asked; the database refuses it once the client answered (Task 23 M2).
export async function deleteStip(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { data: stip, error: readError } = await supabase.from("submission_stips").select("client_id").eq("id", data.id).maybeSingle();
    if (readError) throw dbFailure(readError, "check the condition");
    if (!stip) throw fail("Condition not found.");
    await requireFundingClient(supabase, stip.client_id, PACK_ONLY);
    await requireModule(stip.client_id, "lender_hub");
    const { data: rows, error } = await supabase.from("submission_stips").delete().eq("id", data.id).select("id");
    if (error?.code === "22023") throw fail("The client already sent a file for this condition. Mark it cleared instead.");
    return writtenId(rows, error, "delete the condition", "Condition not found.");
  });
}

const STIP_REFUSALS = [
  "This condition was already asked of the client.",
  OFFER_WORDS.closedSubmission,
  "Add a contact to this deal first: the client answers on a link.",
  "This link already asks for 50 items. Turn it off and ask again: a new link is made.",
] as const;

// Puts a stip on the client's link: the deal's newest open link, else a new one whose path comes back once in `link`. The client reads the
// title, so it passes the claims check first (FC32). Then the stip message is a task for the deal's owner (else the caller).
export async function askClientForStip(input: { stip_id: number }): Promise<ActionResult<{ link: string | null; unsent: string | null }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ stip_id: recordId() }), input);
    const { data: stip, error: readError } = await supabase
      .from("submission_stips")
      .select("client_id, title, clients!inner(name), submissions!inner(opportunity_id, opportunities!inner(contact_id, owner_user_id))")
      .eq("id", data.stip_id)
      .maybeSingle();
    if (readError) throw dbFailure(readError, "check the condition");
    if (!stip) throw fail("Condition not found.");
    await requireFundingClient(supabase, stip.client_id, PACK_ONLY);
    await requireModule(stip.client_id, "lender_hub");
    const problem = claimProblems(stip.title)[0];
    if (problem) throw fail(`The client reads this title. ${problem}`);

    const expires = linkExpiry();
    const { data: made, error } = await supabase.rpc("stip_ask_client", {
      p_stip_id: data.stip_id,
      p_expires_at: expires,
      p_due_at: new Date(Date.now() + DOCS_REMINDER_DAYS * DAY_MS).toISOString(),
    });
    if (error) throw said(error, STIP_REFUSALS, "Could not ask the client. Reload the page and try again.", "ask the client");
    const deal = stip.submissions.opportunities;
    return queued(supabase, await newLinkPath(stip.client_id, made, expires, OFFER_WORDS.stipLinkOff), {
      client_id: stip.client_id,
      contact_id: deal.contact_id,
      opportunity_id: stip.submissions.opportunity_id,
      template: "stip_requested",
      values: { business: stip.clients.name, stip: stip.title },
      due_at: new Date().toISOString(),
      assignee_user_id: deal.owner_user_id ?? userId,
    });
  });
}

// ---------------------------------------------------------------- offers

// A figure left blank is null: not stated.
const offerSchema = z.object({
  submission_id: recordId(),
  id: recordId().optional(),
  amount: optionalDollars(),
  net_disbursed: optionalDollars(),
  total_repayment: optionalDollars(),
  term_months: optionalWhole(0, 1200),
  payment: optionalDollars(),
  payment_frequency: blankText(60),
  fees_text: blankText(2000),
  prepayment_text: blankText(2000),
  personal_guarantee: z.enum(["yes", "no", ""], { error: "Choose yes, no or not stated" }).transform((v) => (v === "" ? null : v === "yes")),
  collateral_text: blankText(2000),
  holdback_text: blankText(2000),
  rate_text: blankText(2000),
  expires_on: optionalDay,
  basis_amount: optionalDollars(),
});

export type OfferInput = { [K in keyof z.input<typeof offerSchema>]: z.input<typeof offerSchema>[K] };

// Records an offer's figures as the lender states them, or saves an offer's figures while it is unpublished.
export async function saveOffer(input: OfferInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(offerSchema, input);
    const sub = await submissionOf(supabase, data.submission_id);
    await requireModule(sub.client_id, "lender_hub");
    const figures = {
      amount_cents: data.amount,
      net_disbursed_cents: data.net_disbursed,
      total_repayment_cents: data.total_repayment,
      term_months: data.term_months,
      payment_cents: data.payment,
      payment_frequency: data.payment_frequency,
      fees_text: data.fees_text,
      prepayment_text: data.prepayment_text,
      personal_guarantee: data.personal_guarantee,
      collateral_text: data.collateral_text,
      holdback_text: data.holdback_text,
      rate_text: data.rate_text,
      expires_on: data.expires_on,
      basis_amount_cents: data.basis_amount,
    };
    const { data: rows, error } =
      data.id === undefined
        ? await supabase
            .from("offers")
            .insert({ client_id: sub.client_id, submission_id: data.submission_id, opportunity_id: sub.opportunity_id, ...figures })
            .select("id")
        : await supabase.from("offers").update(figures).eq("id", data.id).eq("submission_id", data.submission_id).select("id");
    // a published offer is not the member's to change: the update matches no row
    return writtenId(rows, error, "save the offer", "This offer is published: its figures no longer change.");
  });
}

const publishSchema = z
  .object({
    offer_id: recordId(),
    disclosure_document_id: recordId("Choose the lender's disclosure").nullable(),
    no_disclosure_reason: z.enum(NO_DISCLOSURE_CHOICES, { error: "Choose a reason from the list" }).nullable(),
  })
  .refine((v) => v.disclosure_document_id === null || v.no_disclosure_reason === null, {
    path: ["no_disclosure_reason"],
    message: "Choose the disclosure or a reason, not both",
  });

const PUBLISH_REFUSALS = [
  "This offer is already published.",
  OFFER_WORDS.closedSubmission,
  "Add a contact to this deal first: the client sees the offer on a link.",
  "This link already asks for 50 items. Make a new link for the offer.",
] as const;

// What the client reads of an offer that staff typed: the lender's name and the lender's words.
const READ_BY_CLIENT = [
  ["payment_frequency", LINK_COPY.figurePaymentFrequency],
  ["holdback_text", LINK_COPY.figureHoldback],
  ["rate_text", LINK_COPY.figureRate],
  ["fees_text", LINK_COPY.figureFees],
  ["prepayment_text", LINK_COPY.figurePrepayment],
  ["collateral_text", LINK_COPY.figureCollateral],
] as const;

// Publishes an offer for the client, with the lender's disclosure attached or not (EN642: the lender sends it; CR023 shows its message when
// an attached file or a reason given does not fit): onto the deal's newest open link, else onto a new one whose path comes back once in
// `link` (carry 3). Then the offer message is a task for the deal's owner (else the caller).
export async function publishOffer(input: {
  offer_id: number;
  disclosure_document_id: number | null;
  no_disclosure_reason: (typeof NO_DISCLOSURE_CHOICES)[number] | null;
}): Promise<ActionResult<{ link: string | null; unsent: string | null }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(publishSchema, input);
    const { data: offer, error: readError } = await supabase
      .from("offers")
      .select(
        "client_id, opportunity_id, payment_frequency, holdback_text, rate_text, fees_text, prepayment_text, collateral_text, submissions!inner(lenders!inner(name, class), opportunities!inner(contact_id, owner_user_id))",
      )
      .eq("id", data.offer_id)
      .maybeSingle();
    if (readError) throw dbFailure(readError, "check the offer");
    if (!offer) throw fail("Offer not found.");
    await requireFundingClient(supabase, offer.client_id, PACK_ONLY);
    await requireModule(offer.client_id, "lender_hub");
    // FX-0: the bank reason holds only for a lender recorded as a bank, the evidence the CRM keeps (offer_publish checks it too)
    const lender = offer.submissions.lenders;
    if (data.no_disclosure_reason === "bank_financer" && lender.class !== "bank_sba") {
      throw invalid({ no_disclosure_reason: `${lender.name} is not recorded as a bank. Leave the reason blank, or change the lender's kind first.` });
    }
    // the client reads the lender's name and words (FC32); a lender document may say pre-approved
    const read: [string, string | null][] = [["Lender", offer.submissions.lenders.name], ...READ_BY_CLIENT.map(([key, label]): [string, string | null] => [label, offer[key]])];
    for (const [label, value] of read) {
      const problem = value ? claimProblems(value, { lenderDocument: true })[0] : undefined;
      if (problem) throw fail(`The client reads this offer. ${label}: ${problem}`);
    }

    const expires = linkExpiry();
    const { data: made, error } = await supabase.rpc("offer_publish", {
      p_offer_id: data.offer_id,
      p_disclosure_document_id: data.disclosure_document_id as number, // the generated type cannot say null
      p_no_disclosure_reason: data.no_disclosure_reason as string,
      p_expires_at: expires,
    });
    if (error) throw said(error, PUBLISH_REFUSALS, "Could not publish the offer. Reload the page and try again.", "publish the offer");
    const deal = offer.submissions.opportunities;
    const template: TemplateKey = "offer_ready";
    return queued(supabase, await newLinkPath(offer.client_id, made, expires, OFFER_WORDS.offerLinkOff), {
      client_id: offer.client_id,
      contact_id: deal.contact_id,
      opportunity_id: offer.opportunity_id,
      template,
      values: {},
      due_at: new Date().toISOString(),
      assignee_user_id: deal.owner_user_id ?? userId,
    });
  });
}
