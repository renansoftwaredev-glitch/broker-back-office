"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { claimProblems } from "@/lib/funding/claims";
import { DOCS_REMINDER_DAYS, LINK_EXPIRY_DAYS, LINK_MAX_ITEMS } from "@/lib/funding/thresholds";
import { PACKAGE_KINDS } from "@/lib/grants/ops/checklist";
import { FunderResearchChecklistSource } from "@/lib/grants/ops/sources/checklist-source";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { DAY_MS } from "@/lib/time";
import { issueDocumentLink } from "@/lib/vault/link";
import { attempt, begin, blankText, dbFailure, fail, invalid, optionalText, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant platform Phase 5 (spec §5.3, §5.9, §8; ruling T3-a): an application's document checklist. Assigned staff, owners and admins add
// items, attach the workspace's documents and accept them; only owners and admins waive one (GR004). "Ask the client" makes one document
// link for the workspace's primary contact in the database (grant_package_request, through document_link_create); only then is its token
// issued with the service role (issueDocumentLink, as offers.ts does), and the path is shown once. Each refusal is said in the house words,
// read by its code, never by the message text.

const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const ITEM_NOT_FOUND = "This checklist item was not found. Open the application again.";
const NO_PRIMARY_CONTACT = "This customer has no primary contact, and the link goes to that contact. Choose one on the customer's workspace first.";

// The client reads an item's title on the link (FC32): no promise, no tool name, as createDocumentLink checks its titles.
const claims = (text: string, ctx: z.RefinementCtx) => {
  const problem = claimProblems(text)[0];
  if (problem) ctx.addIssue({ code: "custom", message: problem });
};

// The application or item through row-level security, with the grant desk on its client's plan. Returns the client.
async function reachable(supabase: Supabase, table: "grant_applications" | "grant_package_items", id: number, notFound: string): Promise<number> {
  const { data, error } = await supabase.from(table).select("client_id").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the grant checklist");
  if (!data) throw fail(notFound);
  await requireModule(data.client_id, "grant_desk");
  return data.client_id;
}

const addSchema = z.object({
  applicationId: recordId(),
  title: requiredText("Enter what the funder asks for").superRefine(claims),
  kind: z.enum(PACKAGE_KINDS, { error: "Choose what kind of item this is" }),
  required: z.boolean({ error: "Say whether the funder requires it" }),
  citationUrl: blankText(2000).refine((url) => url === null || /^https:\/\/\S+$/.test(url), "Use a web address that starts with https://").nullish(),
  citationQuote: optionalText(2000),
});

// Adds an item in the funder's words, with where the funder asks for it when known. GR014: archived.
export async function addChecklistItem(input: z.input<typeof addSchema>): Promise<ActionResult<{ item_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(addSchema, input);
    await reachable(supabase, "grant_applications", data.applicationId, APPLICATION_NOT_FOUND);
    const { data: id, error } = await supabase.rpc("grant_package_item_add", {
      p_application_id: data.applicationId, p_title: data.title, p_kind: data.kind, p_required: data.required,
      p_citation_url: data.citationUrl ?? undefined, p_citation_quote: data.citationQuote ?? undefined,
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error) throw dbFailure(error, "add the checklist item"); // CR020 reads as a sensitive number
    refresh();
    return { ok: true, data: { item_id: id } };
  });
}

const researchSchema = z.object({ applicationId: recordId() });

// Bridge B1: adds the funder's required documents from the grant's approved research, built by the database from each rule. The client reads
// an item's title on the link (FC32), so a title with a promise or a tool name is left out (leftOut), for staff to add by hand in plain words.
// GR520: no approved research; GR521: test research for a live application; GR014: archived.
export async function addResearchItems(input: z.input<typeof researchSchema>): Promise<ActionResult<{ added: number; leftOut: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(researchSchema, input);
    await reachable(supabase, "grant_applications", data.applicationId, APPLICATION_NOT_FOUND);
    let candidates;
    try {
      candidates = (await new FunderResearchChecklistSource().items(supabase, data.applicationId)).filter((c) => !c.added);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "42501") throw fail(APPLICATION_NOT_FOUND);
      throw dbFailure({ code }, "read the funder research");
    }
    const ids = candidates.flatMap((c) => (c.ref !== null && claimProblems(c.title).length === 0 ? [c.ref] : []));
    const leftOut = candidates.length - ids.length;
    if (ids.length === 0) return { ok: true, data: { added: 0, leftOut } };
    const { data: added, error } = await supabase.rpc("grant_package_items_from_research", { p_application_id: data.applicationId, p_profile_item_ids: ids });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error) throw dbFailure(error, "add the funder's documents"); // GR014, GR520, GR521 and CR020 in their words
    refresh();
    return { ok: true, data: { added, leftOut } };
  });
}

const attachSchema = z.object({ itemId: recordId(), grantDocumentId: recordId("Choose a document").nullable() });

// Attaches one of this workspace's grant documents to the item (null takes it off). Another document needs its own acceptance.
export async function attachChecklistDocument(input: z.input<typeof attachSchema>): Promise<ActionResult<{ item_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(attachSchema, input);
    await reachable(supabase, "grant_package_items", data.itemId, ITEM_NOT_FOUND);
    const { error } = await supabase.rpc("grant_package_item_set", {
      p_item_id: data.itemId,
      p_grant_document_id: data.grantDocumentId as number, // the generated type says number; null takes the document off
    });
    if (error?.code === "42501") throw fail(ITEM_NOT_FOUND);
    if (error?.code === "23503") throw invalid({ grantDocumentId: "Choose one of this customer's grant documents" }); // R1
    if (error) throw dbFailure(error, "attach the document");
    refresh();
    return { ok: true, data: { item_id: data.itemId } };
  });
}

const itemSchema = z.object({ itemId: recordId() });

// Records that you checked the attached document fits the item.
export async function acceptChecklistItem(input: z.input<typeof itemSchema>): Promise<ActionResult<{ item_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(itemSchema, input);
    await reachable(supabase, "grant_package_items", data.itemId, ITEM_NOT_FOUND);
    const { error } = await supabase.rpc("grant_package_item_accept", { p_item_id: data.itemId });
    if (error?.code === "42501") throw fail(ITEM_NOT_FOUND);
    if (error?.code === "22023") throw fail("Attach the document first, then accept it.");
    if (error) throw dbFailure(error, "accept the document");
    refresh();
    return { ok: true, data: { item_id: data.itemId } };
  });
}

const waiveSchema = z.object({
  itemId: recordId(),
  note: requiredText("Say why the funder does not need this", 1000).min(10, "Use at least 10 characters"),
});

// Waives the item with the reason: the funder does not need it from this customer. GR004: owners and admins only.
export async function waiveChecklistItem(input: z.input<typeof waiveSchema>): Promise<ActionResult<{ item_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(waiveSchema, input);
    await reachable(supabase, "grant_package_items", data.itemId, ITEM_NOT_FOUND);
    const { error } = await supabase.rpc("grant_package_item_waive", { p_item_id: data.itemId, p_note: data.note });
    if (error?.code === "42501") throw fail(ITEM_NOT_FOUND);
    if (error) throw dbFailure(error, "waive the item");
    refresh();
    return { ok: true, data: { item_id: data.itemId } };
  });
}

const askSchema = z.object({
  applicationId: recordId(),
  itemIds: z
    .array(recordId("Choose the items again"), { error: "Choose at least one item" })
    .min(1, "Choose at least one item")
    .max(LINK_MAX_ITEMS, `A link asks for at most ${LINK_MAX_ITEMS} items`),
});

// Asks the client for these items on one link for the workspace's primary contact, live LINK_EXPIRY_DAYS, with its reminder task due in
// DOCS_REMINDER_DAYS. Returns the link's path, the only time its token is shown.
export async function askClientForItems(input: z.input<typeof askSchema>): Promise<ActionResult<{ link: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(askSchema, input);
    const clientId = await reachable(supabase, "grant_applications", data.applicationId, APPLICATION_NOT_FOUND);
    const now = Date.now();
    const expiresAt = new Date(now + LINK_EXPIRY_DAYS * DAY_MS).toISOString();
    const { data: linkId, error } = await supabase.rpc("grant_package_request", {
      p_application_id: data.applicationId,
      p_item_ids: data.itemIds,
      p_expires_at: expiresAt,
      p_due_at: new Date(now + DOCS_REMINDER_DAYS * DAY_MS).toISOString(),
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    // fix round 1 (I1): an item already waiting on an open link is refused too
    if (error?.code === "22023") throw invalid({ itemIds: "Choose items of this application that still need a document and are not already asked for" });
    if (error?.code === "P0002") throw fail(NO_PRIMARY_CONTACT);
    if (error) throw dbFailure(error, "ask the client");
    const link = await issueDocumentLink(scopedDb(createAdminSupabase(), clientId), linkId, expiresAt);
    refresh(); // the items point at the link either way; a turned-off link reads as no open request
    if (link === null) throw fail("The link could not be made, so it was turned off. Try again."); // EN154
    return { ok: true, data: { link } };
  });
}
