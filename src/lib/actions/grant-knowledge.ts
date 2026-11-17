"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { officialUrl } from "@/lib/grants/knowledge/fetch";
import { freshnessDays, LICENCE_USES, mayFetchAgain, neverFetched } from "@/lib/grants/knowledge/licence";
import { DOC_TYPE_WORDS, SECTION_KIND_WORDS, THIRD_PARTY_WORDS } from "@/lib/grants/knowledge/words";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { failureCode } from "@/lib/sync/worker";
import {
  attempt, blankText, begin, CODE_MESSAGES, dbFailure, fail, invalid, optionalDay, recordId, requireClientAdmin, requiredText, type Supabase,
} from "./common";
import type { ActionResult } from "./result";

// Phase 3 Task 8 (spec §4.2, §7.2, §15.6; ruling P7): the Knowledge page's actions. The database is the authority: each grant_knowledge_*
// writer checks the caller's role (an agency's item: its owner or admin, GR004; a shared item: the platform owner, GR030) and the licence's
// Needs (GR032, GR045); these check the fields first, so a person reads which one is missing, and say each refusal in the house words, read by
// its code. A recorded licence check queues the item's fetch (fetch_official_document, dedupe fetch_doc:<id>), as "Check again" does: the job
// queue is the service role's, so it is reached only after the member's own session wrote or read the item. Fix round 1: a link-only or
// excluded document is never fetched (ruling T8-a); Check again takes only a document whose licence check is in force (M-6); and an item is
// this client's only when it is shared or the client's agency's own (M-7), as the page lists them.

const NOT_FOUND = "This knowledge item was not found. Open Knowledge again.";
const QUEUE_FAILED = "The licence check was saved, but the document's fetch could not be queued. Choose Check again.";
const NOT_ALLOWED = "This cannot be recorded as given. Open Knowledge again and check each field.";
const PLAIN_URL = "Use a plain https address, such as https://www.nsf.gov/policies/pappg.jsp";
const NOT_FETCHED_AGAIN = "Only a document whose licence check is recorded and in force, and that is not link only, is fetched again.";

// The client's agency through row-level security, with the grant desk on its plan.
async function clientAgency(supabase: Supabase, clientId: number): Promise<number> {
  const { data, error } = await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the client");
  if (!data) throw fail("This client was not found.");
  await requireModule(clientId, "grant_desk");
  return data.agency_id;
}

// The item through row-level security, when it is this client's: shared, or the client's agency's own. Anything else is not found.
async function clientItem(supabase: Supabase, agencyId: number, id: number) {
  const { data, error } = await supabase
    .from("grant_knowledge_items")
    .select("id, owner_agency_id, source_url, doc_type, licence_status, licence_scope, reviewed_at, revoked_at, licence_expires_on")
    .eq("id", id)
    .maybeSingle();
  if (error) throw dbFailure(error, "read the knowledge item");
  if (!data || (data.owner_agency_id !== null && data.owner_agency_id !== agencyId)) throw fail(NOT_FOUND);
  return data;
}

// Gate 3A M-1: the fetch is queued only once the platform owner approved official documents; an unapproved fetch would only fail and tell
// owners and admins of a failure they cannot act on (ruling T13-d I-1, as startFunderResearch checks). Fix round 1 (ruling T18a-a): before
// then the item is marked as the fetch job marks it (source_not_approved, no next check), so its row says it waits for the source and the
// daily run fetches it once the source is approved. False when it waits.
async function queueFetch(clientId: number, itemId: number): Promise<boolean> {
  const admin = createAdminSupabase();
  const { data: usable, error } = await admin.rpc("grant_source_usable", { p_key: "official_documents" });
  if (error) throw new Error(`Could not read a source's approval (database error ${error.code ?? "unknown"})`);
  if (usable !== true) {
    const { error: checkedError } = await admin.rpc("grant_knowledge_item_checked", { p_item_id: itemId, p_code: "source_not_approved" });
    if (checkedError) throw new Error(`Could not record a document check (database error ${checkedError.code ?? "unknown"})`);
    return false;
  }
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: itemId }, clientId, dedupeKey: `fetch_doc:${itemId}` });
  return true;
}

const keys = (words: Readonly<Record<string, unknown>>) => Object.keys(words) as [string, ...string[]];
// the address as the knowledge tables store it (officialUrl, the fetcher's own check), so the database never refuses it
const officialAddress = (needed: string) =>
  requiredText(needed, 2000).transform((url, ctx) => {
    const href = officialUrl(url);
    if (!href) ctx.issues.push({ code: "custom", message: PLAIN_URL, input: url });
    return href ?? "";
  });
const ALN = /^\d{2}\.\d{3}$/;

// ---------------------------------------------------------------- Add a source

const addSchema = z
  .strictObject({
    client_id: recordId(),
    shared: z.boolean().default(false), // the platform owner's: every agency reads it
    title: requiredText("Name the document", 1000),
    source_url: officialAddress("Enter the official page's address"),
    doc_type: z.enum(keys(DOC_TYPE_WORDS).filter((k) => k !== "playbook") as [string, ...string[]], { error: "Choose the kind of document" }),
    scope: z.enum(["global", "funder"], { error: "Choose what it applies to" }),
    funder_id: recordId("Choose the funder").nullish(),
    publisher: blankText(500).nullish(),
    version_label: blankText(200).nullish(),
    assistance_listings: z
      .string()
      .trim()
      .transform((t) => t.split(/[\s,]+/).filter(Boolean))
      .refine((list) => list.length <= 20 && list.every((n) => ALN.test(n)), "Use numbers like 10.080, separated by commas")
      .nullish(),
    summary_note: blankText(1000).nullish(),
    evidence_label: z.enum(["verified", "verified_mirror", "reported"], { error: "Say where you read it" }),
    mirror_url: z.union([z.literal(""), officialAddress("Enter the mirror's address")]).nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.scope === "funder" && !v.funder_id) ctx.addIssue({ code: "custom", path: ["funder_id"], message: "Choose the funder" });
    if (v.evidence_label === "verified_mirror" && !v.mirror_url) ctx.addIssue({ code: "custom", path: ["mirror_url"], message: "Enter the mirror's address" });
  });

// "Add a source" (spec §15.6): the item waits for its licence review as link_only, and the agency's owners and admins (a shared item: the
// platform's) are told by grant_knowledge_item_add. It is fetched once its licence check is recorded.
export async function addKnowledgeItem(input: z.input<typeof addSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(addSchema, input);
    const agencyId = await clientAgency(supabase, data.client_id);
    const { data: id, error } = await supabase.rpc("grant_knowledge_item_add", {
      p: {
        agency_id: data.shared ? null : agencyId, scope: data.scope, funder_id: data.scope === "funder" ? data.funder_id : null, doc_type: data.doc_type,
        title: data.title, source_url: data.source_url, publisher: data.publisher ?? null, version_label: data.version_label ?? null,
        assistance_listings: data.assistance_listings ?? [], summary_note: data.summary_note ?? null, evidence_label: data.evidence_label,
        mirror_url: data.mirror_url || null, freshness_days: freshnessDays(data.doc_type, false),
      },
    });
    if (error?.code === "23505") throw invalid({ source_url: "This address is already in the list." });
    if (error?.code === "22023" || error?.code === "23514") throw fail(NOT_ALLOWED);
    if (error) throw dbFailure(error, "add the source"); // GR004, GR030, CR020 in their own words
    refresh();
    return { ok: true, data: { id } };
  });
}

// ---------------------------------------------------------------- Record the licence check

const reviewSchema = z
  .strictObject({
    client_id: recordId(),
    id: recordId(),
    licence_status: z.enum(["public_domain_us_gov", "open_licence", "licensed", "permission_on_file", "link_only"], { error: "Choose the licence" }),
    evidence_label: z.enum(["verified", "verified_mirror"], { error: "Say where you checked it" }),
    licence_basis: blankText(1000).nullish(),
    licence_reference: blankText(1000).nullish(),
    licence_scope: z.array(z.enum(LICENCE_USES)).default([]),
    licence_expires_on: optionalDay.nullish(),
    third_party_flags: z.array(z.enum(keys(THIRD_PARTY_WORDS))).default([]),
    attribution_text: blankText(1000).nullish(),
  })
  // spec §7.2's Needs for each status, as grant_knowledge_item_review requires them (GR032), each on its own field
  .superRefine((v, ctx) => {
    const need = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    const s = v.licence_status;
    if (s === "public_domain_us_gov" && !v.licence_basis?.includes("17 U.S.C. 105")) need("licence_basis", "Cite 17 U.S.C. 105 and the federal body, as the basis");
    if (s === "open_licence") {
      if (!v.licence_basis) need("licence_basis", "Name the licence and its version");
      if (!v.licence_reference || !/^https:\/\/\S+$/.test(v.licence_reference)) need("licence_reference", "Enter the licence's address, starting with https://");
      if (!v.attribution_text) need("attribution_text", "Enter the attribution the licence asks for");
    }
    if (s === "licensed" || s === "permission_on_file") {
      if (!v.licence_basis) need("licence_basis", s === "licensed" ? "Name the agreement" : "Say who gave the permission, and when");
      if (!v.licence_reference) need("licence_reference", "Say where the signed copy is kept");
      if (v.licence_scope.length === 0) need("licence_scope", "Tick what it allows");
      if (!v.licence_expires_on) need("licence_expires_on", "Enter the day it ends");
    }
  });

// The licence check (spec §7.2). The open licence's scope is every use or none (the form sends it so); licensed and permission_on_file are an
// agency's own items only (the form offers them there; 22023 otherwise). Then the document is fetched, so the text its licence allows is stored;
// a check that leaves it link only fetches nothing (ruling T8-a). While official documents is unapproved the saved check is still a success:
// the item waits for the source, and its row says so (Task 18a fix round 1).
export async function reviewKnowledgeItem(input: z.input<typeof reviewSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reviewSchema, input);
    const { client_id: clientId, id, ...licence } = data;
    const item = await clientItem(supabase, await clientAgency(supabase, clientId), id);
    const { error } = await supabase.rpc("grant_knowledge_item_review", {
      p_id: id,
      p: { ...licence, licence_basis: licence.licence_basis ?? null, licence_reference: licence.licence_reference ?? null,
           licence_expires_on: licence.licence_expires_on ?? null, attribution_text: licence.attribution_text ?? null },
    });
    if (error?.code === "P0002") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(NOT_ALLOWED);
    if (error) throw dbFailure(error, "record the licence check"); // GR032, GR045, GR004, GR030 in their own words
    if (item.source_url && !neverFetched(licence.licence_status, item.doc_type, licence.licence_scope)) {
      try {
        await queueFetch(clientId, id);
      } catch (cause) {
        console.error("could not queue a document fetch", { itemId: id, code: failureCode(cause) });
        refresh();
        throw fail(QUEUE_FAILED);
      }
    }
    refresh();
    return { ok: true, data: { id } };
  });
}

const excludeSchema = z.strictObject({ client_id: recordId(), id: recordId(), reason: requiredText("Say why it must never be used", 1000) });

// "Never use it", with the reason so nobody adds it again (spec §7.2): its review is cleared and its stored text dropped.
export async function excludeKnowledgeItem(input: z.input<typeof excludeSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(excludeSchema, input);
    await clientItem(supabase, await clientAgency(supabase, data.client_id), data.id);
    const { error } = await supabase.rpc("grant_knowledge_item_exclude", { p_id: data.id, p_reason: data.reason });
    if (error?.code === "P0002") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw invalid({ reason: "Say why in up to 1,000 characters" });
    if (error) throw dbFailure(error, "exclude the item");
    refresh();
    return { ok: true, data: { id: data.id } };
  });
}

const idSchema = z.strictObject({ client_id: recordId(), id: recordId() });

// The licence or permission was withdrawn: the stored text is deleted in the same transaction; the hashes stay.
export async function revokeKnowledgeItem(input: z.input<typeof idSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idSchema, input);
    await clientItem(supabase, await clientAgency(supabase, data.client_id), data.id);
    const { error } = await supabase.rpc("grant_knowledge_item_revoke", { p_id: data.id });
    if (error?.code === "P0002") throw fail(NOT_FOUND);
    if (error) throw dbFailure(error, "record the withdrawn licence");
    refresh();
    return { ok: true, data: { id: data.id } };
  });
}

// ---------------------------------------------------------------- the agency's own playbook

const playbookSchema = z.strictObject({
  client_id: recordId(),
  id: recordId().optional(), // one of the agency's playbooks, saved again
  title: requiredText("Name the playbook", 1000),
  summary_note: blankText(1000).nullish(),
  sections: z
    .array(z.strictObject({ heading: blankText(1000).nullish(), text: requiredText("Write the section", 60_000), section_kind: z.enum(keys(SECTION_KIND_WORDS)).default("other") }))
    .min(1, "Write at least one section")
    .max(100, "Use 100 sections or fewer"),
});

// The agency's playbook (spec §4.2): agency_owned, approved by its writer (an owner or admin), its text stored as a version.
export async function savePlaybook(input: z.input<typeof playbookSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(playbookSchema, input);
    const agencyId = await clientAgency(supabase, data.client_id);
    const { data: id, error } = await supabase.rpc("grant_knowledge_playbook_save", {
      p: { ...(data.id ? { id: data.id } : {}), agency_id: agencyId, title: data.title, summary_note: data.summary_note ?? null, sections: data.sections },
    });
    if (error?.code === "P0002") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(NOT_ALLOWED);
    if (error) throw dbFailure(error, "save the playbook"); // GR004, GR032, CR020 in their own words
    refresh();
    return { ok: true, data: { id } };
  });
}

// ---------------------------------------------------------------- Check again

// "Check again" (owners and admins): the document is fetched again now. The member's own session checks the role and reads the item first
// (row-level security; shared or the client's agency's own); only then is the fetch queued. Only a document with a page whose licence check
// is recorded and in force, and that is not link only or excluded, is fetched again (M-6, ruling T8-a), as the page offers it.
export async function recheckKnowledgeItem(input: z.input<typeof idSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(idSchema, input);
    const agencyId = await clientAgency(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const item = await clientItem(supabase, agencyId, data.id);
    const today = new Date().toISOString().slice(0, 10);
    if (!mayFetchAgain({ hasUrl: item.source_url !== null, reviewed: item.reviewed_at !== null, licenceStatus: item.licence_status, licenceScope: item.licence_scope,
                         docType: item.doc_type, revoked: item.revoked_at !== null, expired: item.licence_expires_on !== null && item.licence_expires_on < today })) {
      throw fail(NOT_FETCHED_AGAIN);
    }
    let queued: boolean;
    try {
      queued = await queueFetch(data.client_id, item.id);
    } catch (cause) {
      console.error("could not queue a document fetch", { itemId: item.id, code: failureCode(cause) });
      throw fail("The check could not be queued. Try again in a minute.");
    }
    refresh();
    if (!queued) throw fail(CODE_MESSAGES.GR029!); // it waits for the source (its row now says so)
    return { ok: true, data: { id: item.id } };
  });
}
