"use server";

import { z } from "zod";
import { buildProposal, factsCheck } from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import { draftSchema, type ProposalDraft } from "@/lib/proposals/draft";
import { loadOffer, loadRoiPacks } from "@/lib/proposals/load";
import { MODULES } from "@/lib/proposals/modules";
import { linkPath, newLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { attempt, begin, dbFailure, fail, idOnly, invalid, recordId, writtenId } from "./common";
import type { ActionResult } from "./result";

// The browser sends the draft as typed and never a number the snapshot trusts: the send rebuilds the proposal on the server from the
// stored draft, the newest pack, the agency's offer and the price catalog. Row-level security limits every call to the client's owners
// and admins. The raw link token leaves only once, in the link returned to the owner who made it; it is never logged. Only the server
// issues it (Ruling EN154): the owner's step stores a hash nobody holds, then proposal_issue_token (service role) sets the token's.

const NOT_FOUND = "Proposal not found.";
const NOT_SENT = "Send the proposal before making a link.";

// The new token of a sent proposal's link, issued with the service role through scopedDb (EN154). When it cannot be issued, the link is
// turned off and `off` is said: what happened and how to recover. Returns the link's path, shown once; never logged.
async function issueProposalLink(clientId: number, proposalId: number, off: string): Promise<string> {
  const db = scopedDb(createAdminSupabase(), clientId);
  const { token, hash } = newLinkToken();
  const { error } = await db.rpc("proposal_issue_token", { p_proposal_id: proposalId, p_token_hash: hash });
  if (!error) return linkPath(token);
  console.error("proposal link: could not issue a token", { code: error.code ?? "UNEXPECTED" });
  const { error: offError } = await db.update("proposals", { link_revoked_at: new Date().toISOString() }).eq("id", proposalId).is("link_revoked_at", null);
  if (offError) throw dbFailure(offError, "turn off the link");
  throw fail(off);
}

const draftInput = z.object({ client_id: recordId(), opportunity_id: recordId(), draft: draftSchema });
const sendInput = z.object({ proposal_id: recordId(), valid_until: z.iso.date({ error: "Choose a day" }) });

// Saves the deal's draft, making the proposal on the first save. The author is the session's user, never the input.
export async function saveProposalDraft(input: { client_id: number; opportunity_id: number; draft: ProposalDraft }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(draftInput, input);
    const { client_id, opportunity_id, draft } = data;
    const { data: rows, error } = await supabase.from("proposals").update({ draft }).match({ client_id, opportunity_id }).select("id");
    if (error) throw dbFailure(error, "save the proposal");
    if (rows[0]) return { ok: true, data: { id: rows[0].id } };
    const { data: made, error: insertError } = await supabase.from("proposals").insert({ client_id, opportunity_id, draft, created_by: userId }).select("id");
    // The composite foreign key refuses a deal that is not this client's.
    if (insertError?.code === "23503") throw fail("Opportunity not found.");
    return writtenId(made, insertError, "save the proposal", "Opportunity not found.");
  });
}

// Sends a new version: checks it, then proposal_send stores it, keeps the first link and moves the deal forward (Task 8). `earlier_link` is
// the link as it stood before this send (null: none yet; "off": turned off, and a send leaves it off), so the editor can say what the
// prospect sees now.
export async function sendProposal(input: {
  proposal_id: number;
  valid_until: string;
}): Promise<ActionResult<{ version: number; link: string | null; earlier_link: "on" | "off" | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(sendInput, input);
    const { data: row, error } = await supabase
      .from("proposals")
      .select("id, client_id, opportunity_id, draft, link_token_hash, link_revoked_at, clients(agency_id, timezone, agencies!clients_agency_id_fkey(name))")
      .eq("id", data.proposal_id)
      .maybeSingle();
    if (error) throw dbFailure(error, "load the proposal");
    if (!row) throw fail(NOT_FOUND);

    const today = localDate(new Date(), row.clients.timezone);
    if (data.valid_until < today || data.valid_until > addDays(today, 90)) throw invalid({ valid_until: "Choose a day from today to 90 days ahead" });

    const draft = draftSchema.safeParse(row.draft);
    if (!draft.success) throw fail("Open the editor and save the proposal again.");
    const [packs, offer] = await Promise.all([loadRoiPacks(supabase), loadOffer(supabase, row.clients.agency_id)]);
    const pack = packs.find((p) => p.key === draft.data.pack_key) ?? null;
    const { content, blockers } = buildProposal({
      number: row.id,
      draft: draft.data,
      pack,
      offer,
      agencyName: row.clients.agencies.name,
      catalog: CATALOG,
      modules: MODULES,
      today,
    });
    if (blockers[0] || !content) throw fail(blockers[0] ?? "Open the editor and save the proposal again.");
    const problems = factsCheck(content);
    if (problems[0]) throw fail(`Not sent: ${problems[0]}`);

    const { data: sent, error: sendError } = await supabase.rpc("proposal_send", { p_proposal_id: row.id, p_content: content, p_valid_until: data.valid_until });
    // SQLSTATEs raised by proposal_send (migration 20261009031131)
    if (sendError?.code === "PR001") throw fail(NOT_FOUND);
    if (sendError?.code === "PR002") throw invalid({ valid_until: "Choose today or a later day" });
    if (sendError) throw dbFailure(sendError, "send the proposal");
    const { version, new_link } = sent as { version: number; new_link: boolean };
    // A link only when this send made it (F14): an overlapping first send gets none and can use "New link". Its token is the server's.
    const earlier_link = row.link_token_hash === null ? null : row.link_revoked_at === null ? "on" : "off";
    const link = new_link
      ? await issueProposalLink(row.client_id, row.id, `Version ${version} is sent, but its link could not be made, so the link is off. Use New link to make one.`)
      : null;
    return { ok: true, data: { version, link, earlier_link } };
  });
}

// A new link for a sent proposal (F28): the old one stops working and a turned-off link is on again. An expired link stays dead,
// because the new hash would keep its expiry; a new version renews it.
export async function newProposalLink(input: { id: number }): Promise<ActionResult<{ link: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { data: row, error } = await supabase.from("proposals").select("client_id, link_token_hash, link_expires_at").eq("id", data.id).maybeSingle();
    if (error) throw dbFailure(error, "load the proposal");
    if (!row) throw fail(NOT_FOUND);
    if (row.link_token_hash === null) throw fail(NOT_SENT);
    if (row.link_expires_at === null || Date.parse(row.link_expires_at) <= Date.now()) throw fail("The link has expired; send a new version.");
    // EN154: the database stores a hash nobody holds for this write, so the old token stops working; the server then issues the new one
    const { data: rows, error: updateError } = await supabase
      .from("proposals")
      .update({ link_token_hash: null, link_revoked_at: null })
      .eq("id", data.id)
      .not("link_token_hash", "is", null)
      .select("id");
    if (updateError) throw dbFailure(updateError, "make a new link");
    if (!rows[0]) throw fail(NOT_SENT);
    return { ok: true, data: { link: await issueProposalLink(row.client_id, data.id, "The new link could not be made, so the link is off. Try New link again.") } };
  });
}

// Turns the link off (F28). "New link" turns it on again with a new token.
export async function turnOffProposalLink(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { data: rows, error } = await supabase
      .from("proposals")
      .update({ link_revoked_at: new Date().toISOString() })
      .eq("id", data.id)
      .not("link_token_hash", "is", null) // no link before the first send, so nothing to turn off
      .is("link_revoked_at", null)
      .select("id");
    return writtenId(rows, error, "turn off the link", "The link is already off.");
  });
}
