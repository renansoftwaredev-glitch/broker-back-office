"use server";

import { z } from "zod";
import { requireFundingClient } from "@/lib/data/lenders";
import { claimProblems } from "@/lib/funding/claims";
import { isChosen } from "@/lib/funding/money";
import { CHOICE_FIRST, DECISION_STATUSES, DECLINE_CODES, NO_DISCLOSURE_CHOICES, OFFER_WORDS, PAYMENT_EVERY, STIP_SET_STATUSES } from "@/lib/funding/offers";
import { statusWords } from "@/lib/funding/submissions";
import { isItemKey } from "@/lib/funding/items";
import { LINK_COPY } from "@/lib/funding/templates";
import { DOCS_REMINDER_DAYS, LINK_EXPIRY_DAYS } from "@/lib/funding/thresholds";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { DAY_MS } from "@/lib/time";
import { issueDocumentLink } from "@/lib/vault/link";
import { attempt, begin, blankText, dbFailure, fail, invalid, optionalDay, optionalDollars, optionalWhole, recordId, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// The lender's answers on a funding deal (Funding Task 25, spec §5.6): the status of a sent submission, its stips (conditions), and its
// offers with the disclosure gate. The database decides each rule (submission_set_status, offer_publish, stip_ask_client and the guards);
// these check the input, the pack and what the client will read, and say every refusal in words. A link made here (when the deal has no
// open link) leaves once, in the result's `link`; only its hash is stored (FC44), and only the server issues it (Ruling EN153). Task F1-2b (funding
// spec §15.2): asking for a stip and publishing an offer are the person's approval of the email to the client (client_message_approve),
// which the engine sends with its own token for the link; never a "Send the client" task (§15.3).
// Each needs the lender hub on the client's plan (plans spec §9.4: requireModule, PL001); a row the plan hides reads as not found.

const PACK_ONLY = "Lender submissions are for deals of clients on the funding pack.";
// the answers before an offer that submission_set_status moves on to Offer received (its chain)
const BEFORE_OFFER = ["submitted", "acknowledged", "in_underwriting", "stips_requested"];

async function submissionOf(supabase: Supabase, id: number) {
  const { data, error } = await supabase.from("submissions").select("client_id, opportunity_id, status").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "check the submission");
  if (!data) throw fail("Submission not found.");
  await requireFundingClient(supabase, data.client_id, PACK_ONLY);
  return data;
}

// Whether the client chose this submission (isChosen, as Mark funded reads it): its status, or an offer of it the client chose
async function chosenSubmission(supabase: Supabase, id: number, status: string): Promise<boolean> {
  if (isChosen(status, [])) return true;
  const { data, error } = await supabase.from("offers").select("client_choice").eq("submission_id", id);
  if (error) throw dbFailure(error, "check the client's choice");
  return isChosen(status, data ?? []);
}

// A database refusal raised with one of these texts is said as is; any other 22023 gets `otherwise`.
const said = (error: { code?: string; message?: string }, plain: readonly string[], otherwise: string, what: string) =>
  error.code === "22023" ? fail(plain.includes(error.message ?? "") ? error.message! : otherwise) : dbFailure(error, what);

// The email to the client, approved by the member who asked or published (Task F1-2b, §15.2): client_message_approve queues it, with its
// reminders, on the deal's open link. The thing itself is already done, so a refused approval never undoes it: with a new link (whose path
// exists only in this result) the result keeps the link and says the email did not go (`unsent`); without one, the failure says so (carry 9).
type Shown = ActionResult<{ link: string | null; unsent: string | null }>;
async function approved(
  supabase: Supabase,
  link: string | null,
  message: { opportunity_id: number; template: "stip_requested" | "offer_ready"; item_keys: string[]; reminders: boolean },
): Promise<Shown> {
  const { error } = await supabase.rpc("client_message_approve", {
    p_opportunity_id: message.opportunity_id,
    p_template: message.template,
    p_values: {},
    p_item_keys: message.item_keys,
    p_reminders: message.reminders,
  });
  if (error) {
    console.error("could not approve the client message", { code: error.code });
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

// submission_set_status's own words for FR47, said as CHOICE_FIRST (fix round 1, EN883, M3)
const CHOICE_FIRST_SAID = "Record the client's choice first: they choose the offer on their link.";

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
    if (error?.code === "22023") throw fail(error.message === CHOICE_FIRST_SAID ? CHOICE_FIRST : `This submission cannot go from ${statusWords(sub.status)} to ${statusWords(data.status)}.`);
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
  // Task F1-2b (§14.2): the catalogue's item it asks for (blank: a title only, never "other"), and its phase (funding: a condition to fund)
  item_key: z
    .string()
    .trim()
    .refine((key) => key === "" || (key !== "other" && isItemKey(key)), "Choose an item from the list, or none")
    .transform((key) => key || null)
    .optional(),
  phase: z.enum(["underwriting", "funding"], { error: "Choose underwriting or funding" }).optional(),
});

// Adds a stip to a sent submission, or saves one (by id): its title, due date, item and phase and, by hand, its status. An item or phase not
// given is left as it is (the database's defaults on a new stip).
export async function saveStip(input: {
  submission_id: number;
  id?: number;
  title: string;
  due_on: string;
  status?: (typeof STIP_SET_STATUSES)[number];
  item_key?: string;
  phase?: "underwriting" | "funding";
}): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(stipSchema, input);
    const sub = await submissionOf(supabase, data.submission_id);
    await requireModule(sub.client_id, "lender_hub");
    // F2-J (ruling EN941, 1): a condition added once the client chose this lender's offer is needed before funding, with no field of its own
    const toFund = data.id === undefined && data.phase === undefined && (await chosenSubmission(supabase, data.submission_id, sub.status));
    const fields = {
      title: data.title,
      due_on: data.due_on,
      ...(data.item_key !== undefined && { item_key: data.item_key }),
      ...(data.phase ? { phase: data.phase } : toFund ? { phase: "funding" as const } : {}),
      ...(data.status ? { status: data.status } : {}),
    };
    const { data: rows, error } =
      data.id === undefined
        ? await supabase.from("submission_stips").insert({ client_id: sub.client_id, submission_id: data.submission_id, ...fields }).select("id")
        : await supabase.from("submission_stips").update(fields).eq("id", data.id).eq("submission_id", data.submission_id).select("id");
    return writtenId(rows, error, "save the condition", "Condition not found.");
  });
}

// F1-2h fix round 2 (R2): the database's words when the condition owns a request another lender's live condition shares (C474)
const SHARED_OWNER = "Another lender is waiting for this item. Mark it cleared instead.";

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
    if (error?.code === "22023") throw fail(error.message === SHARED_OWNER ? SHARED_OWNER : "The client already sent a file for this condition. Mark it cleared instead.");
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
// title, so it passes the claims check first (FC32). Asking is the approval of the stip email (Task F1-2b, §15.2), for the stip's item (other
// for a title-only stip), with reminders on day 1, 3 and 7 until it is uploaded unless the member turned them off.
export async function askClientForStip(input: { stip_id: number; reminders?: boolean }): Promise<ActionResult<{ link: string | null; unsent: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ stip_id: recordId(), reminders: z.boolean().optional() }), input);
    const { data: stip, error: readError } = await supabase
      .from("submission_stips")
      .select("client_id, title, item_key, submissions!inner(opportunity_id)")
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
    return approved(supabase, await newLinkPath(stip.client_id, made, expires, OFFER_WORDS.stipLinkOff), {
      opportunity_id: stip.submissions.opportunity_id,
      template: "stip_requested",
      item_keys: [stip.item_key ?? "other"],
      reminders: data.reminders ?? true,
    });
  });
}

const ONE_DEAL = "Ask for one deal's conditions at a time.";

// Task F1-2g, C464 (EN731): several of one deal's lender conditions in one press. All go on one link in one call (stips_ask_client: all
// or nothing; a new link's path comes back once in `link`), then one approval of the stip email for all their items (other once for the
// title-only ones), so the client gets one email chain that counts them, not one per condition. Up to 20: the most one approval names.
export async function askClientForStips(input: { stip_ids: number[]; reminders?: boolean }): Promise<ActionResult<{ link: string | null; unsent: string | null }>> {
  return attempt(async () => {
    const ids = z.array(recordId()).min(1, "Choose the conditions to ask for").max(20, "Ask for at most 20 conditions at a time")
      .refine((list) => new Set(list).size === list.length, "Choose each condition once");
    const { data, supabase } = await begin(z.object({ stip_ids: ids, reminders: z.boolean().optional() }), input);
    const { data: stips, error: readError } = await supabase
      .from("submission_stips")
      .select("id, client_id, title, item_key, submissions!inner(opportunity_id)")
      .in("id", data.stip_ids);
    if (readError) throw dbFailure(readError, "check the conditions");
    if (!stips || stips.length !== data.stip_ids.length) throw fail("Condition not found.");
    const [first] = stips;
    if (stips.some((s) => s.client_id !== first!.client_id || s.submissions.opportunity_id !== first!.submissions.opportunity_id)) throw fail(ONE_DEAL);
    await requireFundingClient(supabase, first!.client_id, PACK_ONLY);
    await requireModule(first!.client_id, "lender_hub");
    for (const stip of stips) {
      const problem = claimProblems(stip.title)[0];
      if (problem) throw fail(`The client reads this title. ${problem}`);
    }

    const expires = linkExpiry();
    const { data: made, error } = await supabase.rpc("stips_ask_client", {
      p_stip_ids: data.stip_ids,
      p_expires_at: expires,
      p_due_at: new Date(Date.now() + DOCS_REMINDER_DAYS * DAY_MS).toISOString(),
    });
    if (error) throw said(error, [...STIP_REFUSALS, ONE_DEAL], "Could not ask the client. Reload the page and try again.", "ask the client");
    const byId = new Map(stips.map((s) => [s.id, s.item_key ?? "other"]));
    const off = stips.length === 1 ? OFFER_WORDS.stipLinkOff : OFFER_WORDS.stipsLinkOff.replace("{count}", String(stips.length)); // R2: one is singular
    return approved(supabase, await newLinkPath(first!.client_id, made, expires, off), {
      opportunity_id: first!.submissions.opportunity_id,
      template: "stip_requested",
      item_keys: [...new Set(data.stip_ids.map((id) => byId.get(id)!))],
      reminders: data.reminders ?? true,
    });
  });
}

// ---------------------------------------------------------------- offers

// A decimal as typed, from min to max with at most `places` decimals; blank is null.
const decimal = (min: number, max: number, places: number, message: string) =>
  z
    .string()
    .trim()
    .transform((t, ctx) => {
      if (t === "") return null;
      const n = Number(t);
      if (!new RegExp(`^\\d{1,4}(?:\\.\\d{1,${places}})?$`).test(t) || n < min || n > max) ctx.issues.push({ code: "custom", message, input: t });
      return n;
    });
// a percent as basis points (12.5 is 1250)
const bp = (percent: number | null) => (percent === null ? null : Math.round(percent * 100));

// A figure left blank is null: not stated.
const offerSchema = z.object({
  submission_id: recordId(),
  id: recordId().optional(),
  amount: optionalDollars(),
  net_disbursed: optionalDollars(),
  total_repayment: optionalDollars(),
  term_months: optionalWhole(0, 1200),
  payment: optionalDollars(),
  // F2-2a (F-2 spec §9.2): How often, one of four or not stated. The old free-text frequency and the state rule's basis amount are no
  // longer the form's (D10): not taken, so a save leaves them as they are
  payment_every: z.enum([...PAYMENT_EVERY, ""], { error: "Choose how often from the list" }).transform((v) => v || null),
  fees_text: blankText(2000),
  prepayment_text: blankText(2000),
  personal_guarantee: z.enum(["yes", "no", ""], { error: "Choose yes, no or not stated" }).transform((v) => (v === "" ? null : v === "yes")),
  collateral_text: blankText(2000),
  holdback_text: blankText(2000),
  rate_text: blankText(2000),
  expires_on: optionalDay,
  // Task F1-2b (§17.6 R5, §18.2): the lender's own figures as numbers, beside its words above; optional, so a form without them leaves them
  lender_fees: optionalDollars().optional(),
  payoff: optionalDollars().optional(),
  // F2-D (F-2 spec §7.2): the advance on the deal's list it pays off, by id (blank: none); the database keeps it to the offer's own deal
  payoff_advance: z.string().trim().regex(/^(?:[1-9]\d{0,14})?$/, "Choose an advance from the list").transform((v) => (v === "" ? null : Number(v))).optional(),
  term_text: blankText(60).optional(),
  factor_rate: decimal(1, 10, 4, "Enter the factor as the lender states it, from 1 to 10, like 1.35").optional(),
  apr: decimal(0, 1000, 2, "Enter the APR as a percent from 0 to 1000, like 45.99").transform(bp).optional(),
  apr_basis: z.enum(["stated", "estimate", ""], { error: "Choose whether the lender states the APR or estimates it" }).transform((v) => v || null).optional(),
  holdback_percent: decimal(0, 100, 2, "Enter the holdback as a percent from 0 to 100, like 12.5").transform(bp).optional(),
}).superRefine((v, ctx) => {
  // an APR with its basis, both or neither (the database's offers_apr_pair_check)
  if (v.apr != null && v.apr_basis == null) ctx.addIssue({ code: "custom", path: ["apr_basis"], message: "Choose whether the lender states the APR or estimates it" });
  if (v.apr == null && v.apr_basis != null) ctx.addIssue({ code: "custom", path: ["apr"], message: "Enter the APR the lender gives, or leave its basis blank" });
});

export type OfferInput = { [K in keyof z.input<typeof offerSchema>]: z.input<typeof offerSchema>[K] };

// Records an offer's figures as the lender states them, or saves an offer's figures while it is unpublished.
export async function saveOffer(input: OfferInput): Promise<ActionResult<{ id: number; note?: string }>> {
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
      payment_every: data.payment_every,
      fees_text: data.fees_text,
      prepayment_text: data.prepayment_text,
      personal_guarantee: data.personal_guarantee,
      collateral_text: data.collateral_text,
      holdback_text: data.holdback_text,
      rate_text: data.rate_text,
      expires_on: data.expires_on,
      // the new figures only when the form gives them: an older form leaves them as they are
      ...(data.lender_fees !== undefined && { lender_fees_cents: data.lender_fees }),
      ...(data.payoff !== undefined && { payoff_cents: data.payoff }),
      ...(data.payoff_advance !== undefined && { payoff_advance_id: data.payoff_advance }),
      ...(data.term_text !== undefined && { term_text: data.term_text }),
      ...(data.factor_rate !== undefined && { factor_rate: data.factor_rate }),
      ...(data.apr !== undefined && { apr_bp: data.apr }),
      ...(data.apr_basis !== undefined && { apr_basis: data.apr_basis }),
      ...(data.holdback_percent !== undefined && { holdback_bp: data.holdback_percent }),
    };
    const { data: rows, error } =
      data.id === undefined
        ? await supabase
            .from("offers")
            .insert({ client_id: sub.client_id, submission_id: data.submission_id, opportunity_id: sub.opportunity_id, ...figures })
            .select("id")
        : await supabase.from("offers").update(figures).eq("id", data.id).eq("submission_id", data.submission_id).select("id");
    // a published offer is not the member's to change: the update matches no row
    const saved = writtenId(rows, error, "save the offer", "This offer is published: its figures no longer change.");
    // F2-J (ruling EN941, 3): Record an offer sits on the lender's row; a new offer on a submission whose answer comes before an offer is the
    // lender's answer too (Offer received), so nobody records the answer first. Fix round 1 (EN944, 3): every such answer, as
    // submission_set_status allows; the offer is saved first, so when only the move fails it stays saved and the note says so (no error:
    // nothing invites a second offer)
    if (data.id === undefined && BEFORE_OFFER.includes(sub.status)) {
      const { error: moved } = await supabase.rpc("submission_set_status", { p_submission_id: data.submission_id, p_status: "offer", p_decline_code: null as unknown as string });
      if (moved) return { ok: true, data: { id: saved.data.id, note: OFFER_WORDS.answerNotMoved } };
    }
    return saved;
  });
}

// ---------------------------------------------------------------- F2-2a: the client's choice, recorded by staff (F-2 spec §9.2)

// The offer's client and its deal's contact's first name, for the refusal that names them
async function offerOf(supabase: Supabase, id: number) {
  const { data, error } = await supabase.from("offers").select("client_id, submissions!inner(opportunities!inner(contacts(first_name)))").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "check the offer");
  if (!data) throw fail("Offer not found.");
  await requireFundingClient(supabase, data.client_id, PACK_ONLY);
  return { clientId: data.client_id, first: data.submissions.opportunities.contacts?.first_name?.trim() || null };
}

// offer_choice_record's and offer_choice_undo's refusals; the link's names the client by first name (spec §9.2)
const NOT_ON_LINK = "This offer is not on the client's link or has expired, so a choice cannot be recorded.";
const CHOICE_REFUSALS = [
  "This submission is no longer open with the lender, so a choice cannot be recorded.",
  "A choice is already recorded on this offer.",
  "Only a choice recorded from a call can be undone. The client made this choice on their link.",
  "The lender's acceptance is recorded, so this choice stays.",
] as const;
const choiceRefused = (error: { code?: string; message?: string }, first: string | null, what: string) =>
  error.code === "22023" && error.message === NOT_ON_LINK
    ? fail(first ? OFFER_WORDS.notOnLink.replace("{first}", first) : NOT_ON_LINK)
    : said(error, CHOICE_REFUSALS, `Could not ${what}. Reload the page and try again.`, what);

const choiceSchema = z.object({
  offer_id: recordId(),
  choice: z.enum(["accepted", "declined"], { error: "Choose what they decided" }),
  note: requiredText("Say what they said, and when", 300),
});

// Records what the client decided on a call, with what they said and when (staff only, never the client's words on the link): the
// database checks the offer is on the client's link and not expired, its submission still open with the lender, and no choice yet.
export async function recordOfferChoice(input: { offer_id: number; choice: "accepted" | "declined"; note: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(choiceSchema, input);
    const { clientId, first } = await offerOf(supabase, data.offer_id);
    await requireModule(clientId, "lender_hub");
    const { error } = await supabase.rpc("offer_choice_record", { p_offer_id: data.offer_id, p_choice: data.choice, p_note: data.note });
    if (error) throw choiceRefused(error, first, "record the choice");
    return { ok: true, data: { id: data.offer_id } };
  });
}

// Takes back a choice staff recorded, until the lender's acceptance is recorded; the client can then choose on the link again.
export async function undoOfferChoice(input: { offer_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ offer_id: recordId() }), input);
    const { clientId, first } = await offerOf(supabase, data.offer_id);
    await requireModule(clientId, "lender_hub");
    const { error } = await supabase.rpc("offer_choice_undo", { p_offer_id: data.offer_id });
    if (error) throw choiceRefused(error, first, "undo the choice");
    return { ok: true, data: { id: data.offer_id } };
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
  ["term_text", LINK_COPY.figureTerm],
  ["holdback_text", LINK_COPY.figureHoldback],
  ["rate_text", LINK_COPY.figureRate],
  ["fees_text", LINK_COPY.figureFees],
  ["prepayment_text", LINK_COPY.figurePrepayment],
  ["collateral_text", LINK_COPY.figureCollateral],
] as const;

// Publishes an offer for the client, with the lender's disclosure attached or not (EN642: the lender sends it; CR023 shows its message when
// an attached file or a reason given does not fit): onto the deal's newest open link, else onto a new one whose path comes back once in
// `link` (carry 3). Publishing is the approval of the offer email (Task F1-2b, §15.2, §15.4), with no reminders.
export async function publishOffer(input: {
  offer_id: number;
  disclosure_document_id: number | null;
  no_disclosure_reason: (typeof NO_DISCLOSURE_CHOICES)[number] | null;
}): Promise<ActionResult<{ link: string | null; unsent: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(publishSchema, input);
    const { data: offer, error: readError } = await supabase
      .from("offers")
      .select(
        "client_id, opportunity_id, payment_frequency, term_text, holdback_text, rate_text, fees_text, prepayment_text, collateral_text, submissions!inner(lenders!inner(name, class))",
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
    return approved(supabase, await newLinkPath(offer.client_id, made, expires, OFFER_WORDS.offerLinkOff), {
      opportunity_id: offer.opportunity_id,
      template: "offer_ready",
      item_keys: [],
      reminders: false,
    });
  });
}
