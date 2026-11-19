"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { ASSISTANCE_LISTING, AWARD_REFRESH_DAYS } from "@/lib/grants/awards/normalized";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { AI_RULES } from "@/lib/grants/research/ai-rule";
import { PROFILE_PARTS, type ProfilePart } from "@/lib/grants/research/claims";
import { pastedQuote, quoteSection } from "@/lib/grants/research/rule-quote";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { failureCode } from "@/lib/sync/worker";
import { ActionError, attempt, begin, blankText, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Phase 3 Task 16 (spec §4.4.1, §6.7, §15.1, §15.5, §15.10; ruling P7): the Funder research page's actions. The database is the authority:
// the grant_ai_rule_* writers check the caller's reach and role (a grant-level rule: any member of the agency records it, an owner or admin
// approves or replaces it, GR004; a funder-level rule: the platform owner, GR030) and the citation (GR031, GR032, GR048), and tell owners and
// admins. These read through the member's own session first and say each refusal in the house words. Start research queues the grant's
// document fetch and its award syncs, for the asking client (the payer, spec §6.7): the job queue is the service role's, so it is reached only
// after the member's own session read the client and the grant. Task 26 (spec §8.3, §15.2): the research's review, saved by any member,
// approved by an owner or admin, its statements removed with a reason or added from an official document's own words, and Refresh analysis.

const GRANT_NOT_FOUND = CODE_MESSAGES.GR021!;
const RULE_NOT_FOUND = "This AI rule was not found. Open the page again.";
const DOCUMENT_NOT_FOUND = "Choose one of the official documents listed.";
const NOT_ALLOWED = "This rule cannot be recorded as given. Check each field and try again.";
const QUEUE_FAILED = "Research could not be started. Try again in a minute.";
// GR032 from a rule writer is a licence limit on a document that has a licence (carry 5), so the house words ("no recorded licence") would mislead
const QUOTE_LICENCE = "This document's licence does not let us quote these words. Quote fewer words, or choose another document.";

// The client's agency through row-level security, with the grant desk on its plan.
async function clientAgency(supabase: Supabase, clientId: number): Promise<number> {
  const { data, error } = await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the client");
  if (!data) throw fail("This client was not found.");
  await requireModule(clientId, "grant_desk");
  return data.agency_id;
}

// The grant through row-level security, when it is this client's to see: public, or its agency's own.
async function clientGrant(supabase: Supabase, agencyId: number, opportunityId: number) {
  const { data, error } = await supabase.from("grant_opportunities").select("id, assistance_listings")
    .eq("id", opportunityId).or(`owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`).maybeSingle();
  if (error) throw dbFailure(error, "read the grant");
  if (!data) throw fail(GRANT_NOT_FOUND);
  return data;
}

// ---------------------------------------------------------------- Research this funder

const startSchema = z.strictObject({ clientId: recordId(), opportunityId: recordId() });

// "Research this funder" (spec §15.1, §15.5), after a yes in its dialog. Each source only once the platform owner approved it (an unapproved
// one would fail and tell owners and admins every time, ruling T13-d I-1): the grant's own page and documents are registered and fetched
// (fetch_official_document { opportunity_id, requested_by }, which queues one fetch a document), and each Assistance Listing's awards are read
// (sync_awards, list 0) unless a pass is still going or finished within AWARD_REFRESH_DAYS. Every job is the asking client's. Neither makes a
// model call; requested_by marks the documents' research as a person's (Task 23 fix round 1, I-2), so it reads them even unchanged.
// The result says what was queued: `awardsBlocked` when the grant has listings but USAspending is not approved; `incomplete` when a job failed
// to queue after another was queued (fix round 1, M4: the person is told what started, and a second click is safe, by the dedupe keys);
// `limitReached` whether the client account is already at its monthly AI limit, so the person knows reading the text will wait (§6.7).
type Started = { documents: boolean; listings: number; awardsBlocked: boolean; incomplete: boolean; limitReached: boolean };
export async function startFunderResearch(input: z.input<typeof startSchema>): Promise<ActionResult<Started>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(startSchema, input);
    const agencyId = await clientAgency(supabase, data.clientId);
    const grant = await clientGrant(supabase, agencyId, data.opportunityId);
    const listings = [...new Set(grant.assistance_listings.filter((l) => ASSISTANCE_LISTING.test(l)))];
    const { data: read, error: readError } = listings.length > 0
      ? await supabase.from("grant_award_listings").select("listing, detail_done_at").in("listing", listings)
      : { data: [], error: null };
    if (readError) throw dbFailure(readError, "read the award listings");
    const fresh = new Set((read ?? []).filter((l) => l.detail_done_at && Date.now() - Date.parse(l.detail_done_at) < AWARD_REFRESH_DAYS * 86_400_000).map((l) => l.listing));

    const admin = createAdminSupabase();
    const started: Started = { documents: false, listings: 0, awardsBlocked: false, incomplete: false, limitReached: false };
    try {
      const usable = async (key: string) => {
        const { data: yes, error } = await admin.rpc("grant_source_usable", { p_key: key });
        if (error) throw new Error(`Could not read a source's approval (database error ${error.code ?? "unknown"})`);
        return yes === true;
      };
      const [docs, awards] = await Promise.all([usable("official_documents"), usable("usaspending")]);
      if (!docs && !awards) throw fail(CODE_MESSAGES.GR029!);
      let due: string[] = [];
      if (awards && listings.length > 0) {
        const { data: running, error } = await admin.from("grant_jobs").select("payload").eq("kind", "sync_awards").in("status", ["queued", "running"]);
        if (error) throw new Error(`Could not read the award syncs (database error ${error.code ?? "unknown"})`);
        const going = new Set((running ?? []).map((j) => (j.payload as { listing?: unknown }).listing));
        due = listings.filter((l) => !fresh.has(l) && !going.has(l));
      }
      // read before anything is queued, so a failure here never reports a start that did happen as one that did not
      const { data: facts, error: factsError } = await admin.rpc("ai_step_facts", { p_client_id: data.clientId });
      if (factsError) throw new Error(`Could not read the AI limit (database error ${factsError.code ?? "unknown"})`);
      const limit = facts as { used_microcents?: number; cap_cents?: number } | null;
      started.awardsBlocked = !awards && listings.length > 0;
      started.limitReached = (limit?.used_microcents ?? 0) >= (limit?.cap_cents ?? 0) * 1_000_000;
      if (docs) {
        await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: grant.id, requested_by: userId }, clientId: data.clientId, dedupeKey: `fetch_docs:${grant.id}` });
        started.documents = true;
      }
      for (const listing of due) {
        await enqueueGrantJob(admin, { kind: "sync_awards", payload: { listing, phase: "list", n: 0 }, clientId: data.clientId, dedupeKey: `sync_awards:${listing}:list:0` });
        started.listings += 1;
      }
      refresh();
      return { ok: true, data: started };
    } catch (cause) {
      if (cause instanceof ActionError) throw cause;
      console.error("could not start funder research", { opportunityId: grant.id, code: failureCode(cause) });
      if (!started.documents && started.listings === 0) throw fail(QUEUE_FAILED);
      refresh();
      return { ok: true, data: { ...started, incomplete: true } };
    }
  });
}

// ---------------------------------------------------------------- the AI rule (spec §15.10)

const QUOTE_NEEDED = "Paste the sentence that says it";
const ruleFields = {
  client_id: recordId(),
  rule: z.enum(AI_RULES, { error: "Choose what the funder's rule says" }),
  item_id: recordId(DOCUMENT_NOT_FOUND),
  quote: blankText(2000).nullish(), // none for a link-only document (Gate 3A I-1); required for any other (citation)
  disclosure_text: blankText(2000).nullish(),
};
const recordSchema = z.strictObject({ ...ruleFields, opportunity_id: recordId().nullish(), funder_id: recordId().nullish() })
  .refine((v) => (v.opportunity_id ? 1 : 0) + (v.funder_id ? 1 : 0) === 1, { message: NOT_ALLOWED });

// The citation the writer takes: a link-only document by itself (attested by the person recording it, T15-e; the form asks no quote, spec
// §7.2 keeping none from the source, and the writer refuses words over the item's limit: Gate 3A I-1), any other by the section of its
// current version that holds the pasted words (the writer checks them again). Both pasted texts are normalized first (carry 2). Read through
// row-level security, so another agency's private document is one not listed.
async function citation(supabase: Supabase, itemId: number, quote: string | null, disclosure: string | null) {
  const { data: item, error } = await supabase.from("grant_knowledge_items").select("id, licence_status, current_version_id").eq("id", itemId).maybeSingle();
  if (error) throw dbFailure(error, "read the document");
  if (!item) throw invalid({ item_id: DOCUMENT_NOT_FOUND });
  const words = { quote: quote ? pastedQuote(quote) : null, disclosure_text: disclosure ? pastedQuote(disclosure) : null };
  if (item.licence_status === "link_only") return { item_id: item.id, ...words };
  if (!words.quote) throw invalid({ quote: QUOTE_NEEDED });
  if (item.current_version_id === null) throw invalid({ item_id: "This document is not read yet. Choose Research this funder, then record the rule once it is read." });
  // shortcut: every stored section of one version is read to find the quote; past a few MB a version, find it in SQL instead
  const { data: sections, error: sectionsError } = await supabase.from("grant_knowledge_sections").select("id, text")
    .eq("item_id", item.id).eq("version_id", item.current_version_id).not("text", "is", null).order("section_no").limit(500);
  if (sectionsError) throw dbFailure(sectionsError, "read the document's text");
  const section = quoteSection((sections ?? []).map((s) => ({ id: s.id, text: s.text ?? "" })), words.quote);
  if (section === null) throw invalid({ quote: CODE_MESSAGES.GR031! });
  return { section_id: section, ...words };
}

// A refusal of a rule writer in the house words; a quote that is not found (GR031), or that its licence does not let us quote (GR032, in our own
// words), on the quote's field.
function ruleFailure(error: { code?: string; message: string }, what: string): never {
  if (error.code === "GR031") throw invalid({ quote: CODE_MESSAGES.GR031! });
  if (error.code === "GR032") throw invalid({ quote: QUOTE_LICENCE });
  if (error.code === "GR021") throw fail(GRANT_NOT_FOUND);
  if (error.code === "P0002") throw fail(RULE_NOT_FOUND);
  if (error.code === "22023") throw fail(NOT_ALLOWED);
  throw dbFailure(error, what); // GR004, GR030, GR048, CR020 in their own words
}

// "Record this funder's AI rule": a grant-level rule for the client's agency (any member), or, on Sources, a funder-level rule (the platform
// owner). It waits for approval, and grant_ai_rule_record tells the owners and admins (a funder-level rule: the platform's).
export async function recordAiRule(input: z.input<typeof recordSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(recordSchema, input);
    const agencyId = await clientAgency(supabase, data.client_id);
    if (data.opportunity_id) await clientGrant(supabase, agencyId, data.opportunity_id);
    const cited = await citation(supabase, data.item_id, data.quote ?? null, data.disclosure_text ?? null);
    const target = data.opportunity_id ? { opportunity_id: data.opportunity_id, agency_id: agencyId } : { funder_id: data.funder_id! };
    const { data: id, error } = await supabase.rpc("grant_ai_rule_record", { p: { ...target, rule: data.rule, ...cited } });
    if (error) ruleFailure(error, "record the AI rule");
    refresh();
    return { ok: true, data: { id: id! } };
  });
}

const idSchema = z.strictObject({ client_id: recordId(), id: recordId() });

// An owner or admin approves a grant-level rule; the platform owner a funder-level one. Approval checks the citation again (I-2), so a rule
// whose document changed since is refused.
export async function approveAiRule(input: z.input<typeof idSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idSchema, input);
    await clientAgency(supabase, data.client_id);
    const { error } = await supabase.rpc("grant_ai_rule_approve", { p_id: data.id });
    if (error?.code === "22023") throw fail("This AI rule was replaced. Approve the rule that replaced it.");
    if (error) ruleFailure(error, "approve the AI rule");
    refresh();
    return { ok: true, data: { id: data.id } };
  });
}

const supersedeSchema = z.strictObject({ ...ruleFields, id: recordId(), note: requiredText("Say why the rule changed", 1000) });

// "Replace this rule": the only way to change or remove one. The newer cited rule is in force at once (the person replacing it holds the
// approving role); the old one is kept, marked replaced with the note, and the owners and admins are told (carry 1).
export async function supersedeAiRule(input: z.input<typeof supersedeSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(supersedeSchema, input);
    await clientAgency(supabase, data.client_id);
    const cited = await citation(supabase, data.item_id, data.quote ?? null, data.disclosure_text ?? null);
    const { data: id, error } = await supabase.rpc("grant_ai_rule_supersede", { p_id: data.id, p_new: { rule: data.rule, ...cited }, p_note: data.note });
    if (error?.code === "22023") throw fail("This AI rule was already replaced. Open the page again.");
    if (error) ruleFailure(error, "replace the AI rule");
    refresh();
    return { ok: true, data: { id: id! } };
  });
}

// ---------------------------------------------------------------- the research review (spec §8.3, H1; §15.2)

const PROFILE_NOT_FOUND = "This research was not found. Open the page again.";
const REVIEW_FIRST = "Save the review of this research before approving it.";

// A refusal of a research writer in the house words: GR033 (the research changed), GR004 (owners and admins approve) and CR020 in their own;
// P0002 (another agency's research, or a statement that is not the agency's to change) as not found; 22023, an approval before any save.
function reviewFailure(error: { code?: string; message: string }, what: string): never {
  if (error.code === "P0002") throw fail(PROFILE_NOT_FOUND);
  if (error.code === "22023") throw fail(REVIEW_FIRST);
  throw dbFailure(error, what);
}

const reviewSchema = z.strictObject({ client_id: recordId(), profile_id: recordId(), licence_checked: z.boolean() });

// "Save review" (spec §8.3 step 2): any member. The agency's removals so far (each with its note, made by Remove) are kept, so saving says the
// review is done as it stands, with whether each source is the funder's own document. Saving again clears an approval.
// shortcut: the removals are read, then sent back whole, so one another member makes between the two is dropped; save from SQL if two people review one grant at once
export async function saveProfileReview(input: z.input<typeof reviewSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reviewSchema, input);
    const agencyId = await clientAgency(supabase, data.client_id);
    const { data: review, error: readError } = await supabase.from("grant_profile_reviews").select("removed_item_ids, removed_notes")
      .eq("profile_id", data.profile_id).eq("owner_agency_id", agencyId).maybeSingle();
    if (readError) throw dbFailure(readError, "read the review");
    const notes = (review?.removed_notes ?? {}) as Record<string, string>;
    const removed = (review?.removed_item_ids ?? []).map((id) => ({ item_id: id, note: notes[String(id)] ?? "" }));
    const { data: id, error } = await supabase.rpc("grant_profile_review_save", { p_profile_id: data.profile_id, p: { removed, licence_checked: data.licence_checked } });
    if (error) reviewFailure(error, "save the review");
    refresh();
    return { ok: true, data: { id: id! } };
  });
}

const profileSchema = z.strictObject({ client_id: recordId(), profile_id: recordId() });

// "Approve research" (spec §8.3 steps 3 and 4): an owner or admin. The database drafts the agency's eligibility rules as pending, for the
// requirement review, and tells the assigned staff of the agency's open applications on the grant.
export async function approveProfileReview(input: z.input<typeof profileSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(profileSchema, input);
    await clientAgency(supabase, data.client_id);
    const { error } = await supabase.rpc("grant_profile_review_approve", { p_profile_id: data.profile_id });
    if (error) reviewFailure(error, "approve the research");
    refresh();
    return { ok: true, data: { id: data.profile_id } };
  });
}

const removeSchema = z.strictObject({ client_id: recordId(), item_id: recordId(), note: requiredText("Say why this statement is wrong", 1000) });

// "Remove" one statement, with why (any member): it is hidden for this agency only, with every analysis resting on it, and the agency's
// approval of this version is cleared.
export async function removeProfileItem(input: z.input<typeof removeSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(removeSchema, input);
    await clientAgency(supabase, data.client_id);
    const { error } = await supabase.rpc("grant_profile_item_remove", { p_item_id: data.item_id, p_note: data.note });
    if (error) reviewFailure(error, "remove the statement");
    refresh();
    return { ok: true, data: { id: data.item_id } };
  });
}

const addSchema = z.strictObject({
  client_id: recordId(),
  profile_id: recordId(),
  document_id: recordId(DOCUMENT_NOT_FOUND),
  part: z.enum(PROFILE_PARTS.filter((p) => p !== "historical_award") as [ProfilePart, ...ProfilePart[]], { error: "Choose what the sentence is about" }),
  quote: requiredText(QUOTE_NEEDED, 600),
});

// "Add a missed statement" (spec §8.3 step 2): the sentence pasted from one of the grant's official documents (or its funder's) as the
// document writes it. Its section is the first of the document's current version that holds the words (quoteSection, normalized as the stored
// text was); the database checks them again (GR031) and the licence's word limit (GR032), and keeps the statement as this agency's own.
export async function addProfileItem(input: z.input<typeof addSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(addSchema, input);
    await clientAgency(supabase, data.client_id);
    const { data: item, error: itemError } = await supabase.from("grant_knowledge_items").select("id, current_version_id").eq("id", data.document_id).maybeSingle();
    if (itemError) throw dbFailure(itemError, "read the document");
    if (!item?.current_version_id) throw invalid({ document_id: DOCUMENT_NOT_FOUND });
    const { data: sections, error: sectionsError } = await supabase.from("grant_knowledge_sections").select("id, text")
      .eq("item_id", item.id).eq("version_id", item.current_version_id).not("text", "is", null).order("section_no").limit(500);
    if (sectionsError) throw dbFailure(sectionsError, "read the document's text");
    const quote = pastedQuote(data.quote);
    const section = quoteSection((sections ?? []).map((s) => ({ id: s.id, text: s.text ?? "" })), quote);
    if (section === null) throw invalid({ quote: CODE_MESSAGES.GR031! });
    const { data: id, error } = await supabase.rpc("grant_profile_item_add", { p_profile_id: data.profile_id, p: { part: data.part, text: quote, quote, section_id: section } });
    if (error?.code === "GR031") throw invalid({ quote: CODE_MESSAGES.GR031! });
    if (error?.code === "GR032") throw invalid({ quote: QUOTE_LICENCE });
    if (error) reviewFailure(error, "add the statement");
    refresh();
    return { ok: true, data: { id: id! } };
  });
}

// "Refresh analysis" (spec §8.3 step 5), after a yes in its dialog: the patterns and the analysis computed again over the award records linked
// now, an explicit choice that makes a new version needing review and approval. One infer_profile job for the asking client (the payer), the
// person's (requested_by: they are told when it is ready); a second click while it waits is the same job (its dedupe key).
export async function refreshAnalysis(input: z.input<typeof startSchema>): Promise<ActionResult<{ queued: true }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(startSchema, input);
    const agencyId = await clientAgency(supabase, data.clientId);
    const grant = await clientGrant(supabase, agencyId, data.opportunityId);
    try {
      await enqueueGrantJob(createAdminSupabase(), {
        kind: "infer_profile", payload: { opportunity_id: grant.id, final: false, requested_by: userId, refresh: true }, clientId: data.clientId,
        dedupeKey: `infer:${grant.id}:refresh`,
      });
    } catch (cause) {
      console.error("could not queue the analysis refresh", { opportunityId: grant.id, code: failureCode(cause) });
      throw fail(QUEUE_FAILED);
    }
    refresh();
    return { ok: true, data: { queued: true } };
  });
}
