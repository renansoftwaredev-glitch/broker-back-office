"use server";

import { z } from "zod";
import { inForce } from "@/lib/funding/authorizations";
import { attempt, begin, dbFailure, fail, optionalText, recordId, writtenId } from "./common";
import { setDnd } from "./dnd";
import type { ActionResult } from "./result";

const consentSchema = z.object({
  contactId: recordId(),
  channel: z.enum(["sms", "email", "voice"], { error: "Choose sms, email or voice" }),
  purpose: z.enum(["marketing", "transactional"], { error: "Choose marketing or transactional" }),
  status: z.enum(["granted", "revoked"], { error: "Choose granted or revoked" }),
  source: optionalText(200),
  evidence: optionalText(2000),
});

// History is kept (spec section 5): every call adds a row, old rows are never changed. The latest row for a
// (contact, channel, purpose) is the one in force.
export async function recordConsent(
  contactId: number,
  channel: "sms" | "email" | "voice",
  purpose: "marketing" | "transactional",
  status: "granted" | "revoked",
  source?: string | null,
  evidence?: string | null,
): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(consentSchema, { contactId, channel, purpose, status, source, evidence });
    const { data: contact, error: contactError } = await supabase
      .from("contacts")
      .select("client_id")
      .eq("id", data.contactId)
      .maybeSingle();
    if (contactError) throw dbFailure(contactError, "record the consent");
    if (!contact) throw fail("Contact not found.");
    const { data: rows, error } = await supabase
      .from("consents")
      .insert({
        client_id: contact.client_id,
        contact_id: data.contactId,
        channel: data.channel,
        purpose: data.purpose,
        status: data.status,
        source: data.source ?? null,
        evidence: data.evidence ?? null,
      })
      .select("id");
    return writtenId(rows, error, "record the consent", "Consent not found.");
  });
}

// ---------------------------------------------------------------- the consent card's four opt-outs (Task F1-1, funding spec §7.2)

// Each is honoured at once (the 10-business-day limit is never needed), on recordConsent and setDnd as they are and the existing revocation
// (FR25); F1-7 draws the card. The first refusal is the answer: what was recorded before it stays, so a failure never undoes an opt-out.
const recorded = (what: string) => `${what}, recorded by staff on the consent card`;
const contactOnly = z.object({ contactId: recordId() });
type Done = ActionResult<"done">;

async function revokeEach(contactId: number, channel: "sms" | "email" | "voice", purposes: ("marketing" | "transactional")[], what: string): Promise<Done | null> {
  for (const purpose of purposes) {
    const result = await recordConsent(contactId, channel, purpose, "revoked", "staff", recorded(what));
    if (!result.ok) return result;
  }
  return null;
}

async function revokeWithDnd(contactId: number, channel: "sms" | "voice", what: string): Promise<Done> {
  const refused = await revokeEach(contactId, channel, ["marketing", "transactional"], what);
  if (refused) return refused;
  const dnd = await setDnd(contactId, [channel], true);
  return dnd.ok ? { ok: true, data: "done" } : dnd;
}

/** "Stop emails about other funding": email marketing revoked; the emails about their own file still go. */
export async function stopFundingEmails(contactId: number): Promise<Done> {
  return (await revokeEach(contactId, "email", ["marketing"], "Stop emails about other funding")) ?? { ok: true, data: "done" };
}

/** "Stop texts": both text consents revoked and Do not disturb on for texts. */
export async function stopTexts(contactId: number): Promise<Done> {
  return revokeWithDnd(contactId, "sms", "Stop texts");
}

/** "Stop calls": both call consents revoked and Do not disturb on for calls. */
export async function stopCalls(contactId: number): Promise<Done> {
  return revokeWithDnd(contactId, "voice", "Stop calls");
}

/** "Stop sharing with lenders": every data-sharing grant of the contact still in force is revoked (authorization_revoke, FR25). */
export async function stopSharing(contactId: number): Promise<Done> {
  return attempt(async () => {
    const { data, supabase } = await begin(contactOnly, { contactId });
    const { data: grants, error } = await supabase
      .from("authorizations")
      .select("id, contact_id, kind, status, revokes_id, captured_at")
      .eq("contact_id", data.contactId)
      .eq("kind", "data_sharing");
    if (error) throw dbFailure(error, "check the authorizations");
    const all = grants ?? [];
    for (const grant of all.filter((g) => inForce(g, all))) {
      const { error: revokeError } = await supabase.rpc("authorization_revoke", { p_authorization_id: grant.id, p_note: recorded("Stop sharing with lenders") });
      // 22023: a revocation made since this read already ended it (the database's FR25 check)
      if (revokeError && revokeError.code !== "22023") throw dbFailure(revokeError, "revoke the sharing");
    }
    return { ok: true, data: "done" };
  });
}
