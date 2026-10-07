"use server";

import { z } from "zod";
import { attempt, begin, dbFailure, fail, optionalText, recordId, writtenId } from "./common";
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
