"use server";

import { z } from "zod";
import { buildProposal, factsCheck } from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import { draftSchema, type ProposalDraft } from "@/lib/proposals/draft";
import { loadOffer, loadRoiPacks } from "@/lib/proposals/load";
import { MODULES } from "@/lib/proposals/modules";
import { linkPath, newLinkToken } from "@/lib/proposals/token";
import { addDays, localDate } from "@/lib/time";
import { attempt, begin, dbFailure, fail, idOnly, invalid, recordId, writtenId } from "./common";
import type { ActionResult } from "./result";

// The browser sends the draft as typed and never a number the snapshot trusts: the send rebuilds the proposal on the server from the
// stored draft, the newest pack, the agency's offer and the price catalog. Row-level security limits every call to the client's owners
// and admins. The raw link token leaves only once, in the link returned to the owner who made it; it is never logged.

const NOT_FOUND = "Proposal not found.";
const NOT_SENT = "Send the proposal before making a link.";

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

    const link = row.link_token_hash === null ? newLinkToken() : null;
    const { data: sent, error: sendError } = await supabase.rpc("proposal_send", {
      p_proposal_id: row.id,
      p_content: content,
      p_valid_until: data.valid_until,
      p_new_token_hash: (link?.hash ?? null) as string, // the generated type says string; null keeps the stored link (later sends)
    });
    // SQLSTATEs raised by proposal_send (migration 20261009031131)
    if (sendError?.code === "PR001") throw fail(NOT_FOUND);
    if (sendError?.code === "PR002") throw invalid({ valid_until: "Choose today or a later day" });
    if (sendError) throw dbFailure(sendError, "send the proposal");
    const { version, new_link } = sent as { version: number; new_link: boolean };
    // A link only when the database stored this call's hash (F14): an overlapping first send gets none and can use "New link".
    const earlier_link = row.link_token_hash === null ? null : row.link_revoked_at === null ? "on" : "off";
    return { ok: true, data: { version, link: new_link && link ? linkPath(link.token) : null, earlier_link } };
  });
}

// A new link for a sent proposal (F28): the old one stops working and a turned-off link is on again. An expired link stays dead,
// because the new hash would keep its expiry; a new version renews it.
export async function newProposalLink(input: { id: number }): Promise<ActionResult<{ link: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { data: row, error } = await supabase.from("proposals").select("link_token_hash, link_expires_at").eq("id", data.id).maybeSingle();
    if (error) throw dbFailure(error, "load the proposal");
    if (!row) throw fail(NOT_FOUND);
    if (row.link_token_hash === null) throw fail(NOT_SENT);
    if (row.link_expires_at === null || Date.parse(row.link_expires_at) <= Date.now()) throw fail("The link has expired; send a new version.");
    const { token, hash } = newLinkToken();
    const { data: rows, error: updateError } = await supabase
      .from("proposals")
      .update({ link_token_hash: hash, link_revoked_at: null })
      .eq("id", data.id)
      .not("link_token_hash", "is", null)
      .select("id");
    if (updateError) throw dbFailure(updateError, "make a new link");
    if (!rows[0]) throw fail(NOT_SENT);
    return { ok: true, data: { link: linkPath(token) } };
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
