"use server";

import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { loadAuditForProposal } from "@/lib/business-audit/for-proposal";
import { stripeClient, stripeConfigured } from "@/lib/connectors/stripe/client";
import { retireSetupFeeLink, setupFeeLink } from "@/lib/connectors/stripe/platform";
import { NO_STRIPE_PACKS } from "@/lib/payments/provider";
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
const sendInput = z.object({ proposal_id: recordId(), valid_until: z.iso.date({ error: "Choose a day" }), take_payment: z.boolean().optional() });

// Task 25: why "Pay the setup fee" cannot be added, in words; nothing is sent then, so the owner can send again with or without it.
const NO_CARD_PAYMENTS = "Card payments are not set up yet, so nothing was sent. Untick the payment button to send without it.";
const LINK_FAILED = "The payment link could not be made, so nothing was sent. Try again, or untick the payment button.";
const NOT_AGENCY_CLIENT =
  "Card payments go to the agency's own account, so they are offered only on proposals made in the agency's own client. Untick the payment button to send without it.";
const LINK_BUSY = "Stripe is still making the payment link, so nothing was sent. Press Send proposal again in a moment.";
const OLD_LINK_ON = "The earlier version's payment link could not be turned off, so nothing was sent. Try again in a minute.";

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
    if (insertError?.code === "23503") throw fail("Deal not found.");
    return writtenId(made, insertError, "save the proposal", "Deal not found.");
  });
}

// Sends a new version: checks it, then proposal_send stores it, keeps the first link and moves the deal forward (Task 8). `earlier_link` is
// the link as it stood before this send (null: none yet; "off": turned off, and a send leaves it off), so the editor can say what the
// prospect sees now. `take_payment` (Task 25): before the snapshot freezes, a Stripe payment link for Option A's setup fee is made on
// Trifecta's own account (one per version, EN162) and the proposal offers "Pay the setup fee"; card details stay on Stripe's page.
export async function sendProposal(input: {
  proposal_id: number;
  valid_until: string;
  take_payment?: boolean;
}): Promise<ActionResult<{ version: number; link: string | null; earlier_link: "on" | "off" | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(sendInput, input);
    const { data: row, error } = await supabase
      .from("proposals")
      .select("id, client_id, opportunity_id, draft, link_token_hash, link_revoked_at, clients(agency_id, timezone, pack_key, agencies!clients_agency_id_fkey(name, alert_client_id))")
      .eq("id", data.proposal_id)
      .maybeSingle();
    if (error) throw dbFailure(error, "load the proposal");
    if (!row) throw fail(NOT_FOUND);

    const today = localDate(new Date(), row.clients.timezone);
    if (data.valid_until < today || data.valid_until > addDays(today, 90)) throw invalid({ valid_until: "Choose a day from today to 90 days ahead" });

    const draft = draftSchema.safeParse(row.draft);
    if (!draft.success) throw fail("Open the editor and save the proposal again.");
    // Audit Task 14: the reviewed audit the draft names, read with the member's own session (row-level security) before any service-role
    // call (the link below), and only an audit of this deal's business or of the deal (pinned in admin-client-guard.test.ts)
    const [packs, offer, audit] = await Promise.all([
      loadRoiPacks(supabase),
      loadOffer(supabase, row.clients.agency_id),
      draft.data.audit ? loadAuditForProposal(supabase, row.client_id, row.opportunity_id, CATALOG, draft.data.audit.id) : null,
    ]);
    const pack = packs.find((p) => p.key === draft.data.pack_key) ?? null;
    const build = (pay: { id: string; url: string } | null) =>
      buildProposal({ number: row.id, draft: draft.data, pack, offer, agencyName: row.clients.agencies.name, catalog: CATALOG, modules: MODULES, today, payUrl: pay?.url ?? null, payLinkId: pay?.id ?? null, audit });
    let { content, blockers } = build(null);
    if (blockers[0] || !content) throw fail(blockers[0] ?? "Open the editor and save the proposal again.");
    // carry 12 (Task 25 review M4): the newest version sent so far loses its payment link before a new version is made, so a superseded
    // version can no longer be paid; if Stripe cannot turn it off, nothing is sent
    const { data: newest, error: newestError } = await supabase.from("proposal_versions").select("content").eq("proposal_id", row.id).order("version", { ascending: false }).limit(1).maybeSingle();
    if (newestError) throw dbFailure(newestError, "read the proposal's versions");
    if (newest && stripeConfigured()) {
      try {
        await retireSetupFeeLink(stripeClient(), row.id, newest.content);
      } catch (error) {
        const code = error instanceof ProviderError ? error.code : "UNEXPECTED";
        console.error("proposal payment link not turned off", { code, proposalId: row.id });
        throw fail(code === "STRIPE_KEY_IN_USE" || code === "STRIPE_LOCKED" ? LINK_BUSY : OLD_LINK_ON);
      }
    }
    if (data.take_payment) {
      const cents = content.options?.a.prices.setup_all ?? 0;
      // review M5 (EN167): Trifecta's Stripe account takes payment only for the agency's own client for alerts, never another client's
      if (row.clients.agencies.alert_client_id !== row.client_id) throw fail(NOT_AGENCY_CLIENT);
      if (!stripeConfigured() || (NO_STRIPE_PACKS as readonly string[]).includes(row.clients.pack_key ?? "")) throw fail(NO_CARD_PAYMENTS);
      if (cents <= 0) throw fail("Option A has no setup fee, so nothing was sent. Untick the payment button to send without it.");
      // the version this send will be (proposal_send numbers it the same way); a repeat of a send that failed makes the same link
      const { data: last, error: versionError } = await supabase.from("proposal_versions").select("version").eq("proposal_id", row.id).order("version", { ascending: false }).limit(1);
      if (versionError) throw dbFailure(versionError, "read the proposal's versions");
      let url: { id: string; url: string };
      try {
        url = await setupFeeLink(stripeClient(), row.id, (last?.[0]?.version ?? 0) + 1, cents);
      } catch (error) {
        const code = error instanceof ProviderError ? error.code : "UNEXPECTED";
        console.error("proposal payment link failed", { code, proposalId: row.id });
        throw fail(code === "STRIPE_KEY_IN_USE" || code === "STRIPE_LOCKED" ? LINK_BUSY : code === "STRIPE_NOT_SET_UP" ? NO_CARD_PAYMENTS : LINK_FAILED);
      }
      ({ content, blockers } = build(url));
      if (blockers[0] || !content) throw fail(blockers[0] ?? "Open the editor and save the proposal again.");
    }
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
