// The consent card's data for a funding client's contact (Task F1-1, funding spec §7.1; F1-7 draws the card): for each channel and purpose
// the consent in force (since when, how, the evidence), then every authorization the contact gave, newest first, with its kind, its scope
// as stored, the version of the text shown, when it was given and when it was revoked (FR25). Read through the member's own session
// (row-level security). Not a "use server" file: it takes the caller's Supabase client, and an export there would be callable from the
// browser. Task F1-2g (F1-6b concern 1): also Do not disturb for texts (a contact_dnd row for sms), which the send gate obeys, so the deal
// page's contact line reads one place.
import type { Supabase } from "@/lib/actions/common";
import { consentsInForce } from "@/lib/consents";
import { AUTH_KIND_LABELS, type AuthKind, inForce, sameSort } from "@/lib/funding/authorizations";
import { isRecord } from "@/lib/record";
import { rows } from "./load";

export type ConsentInForce = { channel: string; purpose: string; status: string; since: string; source: string | null; evidence: string | null };
export type GivenAuthorization = {
  id: number;
  kind: AuthKind;
  label: string;
  scope: Record<string, unknown>;
  textId: number | null;
  version: number | null;
  givenOn: string;
  revokedOn: string | null;
  inForce: boolean;
};
export type FundingConsents = { consents: ConsentInForce[]; authorizations: GivenAuthorization[] };

const ORDER = ["sms/transactional", "sms/marketing", "email/transactional", "email/marketing", "voice/transactional", "voice/marketing"];

// `dnd` beside the card's own type, so the card and its tests keep their shape
export async function loadFundingConsents(supabase: Supabase, clientId: number, contactId: number): Promise<FundingConsents & { dnd: boolean }> {
  const mine = { client_id: clientId, contact_id: contactId };
  const [consentResult, grantResult, dndResult] = await Promise.all([
    supabase.from("consents").select("id, channel, purpose, status, source, evidence, captured_at").match(mine),
    supabase.from("authorizations").select("id, contact_id, opportunity_id, kind, status, revokes_id, captured_at, scope, text_id").match(mine),
    supabase.from("contact_dnd").select("channel").match({ ...mine, channel: "sms" }),
  ]);
  const consents = consentsInForce(rows(consentResult, "load the consents"))
    .sort((a, b) => ORDER.indexOf(`${a.channel}/${a.purpose}`) - ORDER.indexOf(`${b.channel}/${b.purpose}`))
    .map((c) => ({ channel: c.channel, purpose: c.purpose, status: c.status, since: c.captured_at, source: c.source, evidence: c.evidence }));
  const all = rows(grantResult, "load the authorizations");
  const given = all.filter((a) => a.status === "granted").sort((a, b) => Date.parse(b.captured_at) - Date.parse(a.captured_at) || b.id - a.id);

  const textIds = [...new Set(given.flatMap((a) => (a.text_id === null ? [] : [a.text_id])))].sort((a, b) => a - b);
  const versions = new Map<number, number>();
  if (textIds.length > 0) {
    const texts = rows(await supabase.from("authorization_texts").select("id, version").in("id", textIds), "load the authorization texts");
    for (const t of texts) versions.set(t.id, t.version);
  }
  // FR25, as inForce reads it: the revocation that points at the grant, or a later one of the same contact and kind (for a fee consent, of the
  // same sort: EN901, I1); the first of them
  const revokedOn = (grant: (typeof all)[number]): string | null =>
    all
      .filter((r) => r.status === "revoked" && (r.revokes_id === grant.id || (sameSort(r, grant) && Date.parse(r.captured_at) > Date.parse(grant.captured_at))))
      .map((r) => r.captured_at)
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;

  return {
    consents,
    authorizations: given.map((a) => ({
      id: a.id,
      kind: a.kind as AuthKind,
      label: AUTH_KIND_LABELS[a.kind as AuthKind] ?? a.kind,
      scope: isRecord(a.scope) ? a.scope : {},
      textId: a.text_id,
      version: a.text_id === null ? null : (versions.get(a.text_id) ?? null),
      givenOn: a.captured_at,
      revokedOn: revokedOn(a),
      inForce: inForce(a, all),
    })),
    dnd: rows(dndResult, "load Do not disturb").length > 0,
  };
}
