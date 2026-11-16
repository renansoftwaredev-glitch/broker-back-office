// The consent card's data (Task F1-1, funding spec §7.1; F1-7 draws the card): consents in force merged with every authorization.
import { expect, test } from "vitest";
import { loadFundingConsents } from "@/lib/data/funding-consents";
import { FakeSupabase } from "../actions/fake-supabase";

const at = (day: number) => `2026-10-${String(day).padStart(2, "0")}T15:00:00Z`;

test("one row per channel and purpose in force, then each authorization with its text's version, given on and revoked on", async () => {
  const fake = new FakeSupabase();
  fake.ok("consents.select", [
    { id: 1, channel: "sms", purpose: "transactional", status: "granted", source: "online application", evidence: "form v1, text sha256 ab12", captured_at: at(1) },
    { id: 2, channel: "email", purpose: "marketing", status: "granted", source: "form", evidence: null, captured_at: at(2) },
    { id: 3, channel: "sms", purpose: "transactional", status: "revoked", source: "stop", evidence: "STOP reply", captured_at: at(5) },
  ]);
  fake.ok("authorizations.select", [
    { id: 10, contact_id: 4, opportunity_id: 8, kind: "data_sharing", status: "granted", revokes_id: null, captured_at: at(3), scope: { lender_classes: ["Term loan lenders"] }, text_id: 70 },
    { id: 11, contact_id: 4, opportunity_id: null, kind: "credit_pull", status: "granted", revokes_id: null, captured_at: at(4), scope: { pull_type: "soft", lender_names: ["Acme Capital"] }, text_id: 71 },
    { id: 12, contact_id: 4, opportunity_id: 8, kind: "data_sharing", status: "revoked", revokes_id: 10, captured_at: at(6), scope: {}, text_id: null },
  ]);
  fake.ok("authorization_texts.select", [{ id: 70, version: 2 }, { id: 71, version: 1 }]);
  fake.ok("contact_dnd.select", [{ channel: "sms" }]);

  const card = await loadFundingConsents(fake.client() as never, 7, 4);
  // F1-2g (F1-6b concern 1): Do not disturb for texts, which the send gate obeys, read here so the deal page's contact line reads one place
  expect(card.dnd).toBe(true);
  expect(fake.one("contact_dnd.select").filters).toContainEqual(["match", { client_id: 7, contact_id: 4, channel: "sms" }]);
  expect(card.consents).toEqual([
    { channel: "sms", purpose: "transactional", status: "revoked", since: at(5), source: "stop", evidence: "STOP reply" },
    { channel: "email", purpose: "marketing", status: "granted", since: at(2), source: "form", evidence: null },
  ]);
  expect(card.authorizations).toEqual([
    { id: 11, kind: "credit_pull", label: "Credit report authorization", scope: { pull_type: "soft", lender_names: ["Acme Capital"] }, textId: 71, version: 1, givenOn: at(4), revokedOn: null, inForce: true },
    { id: 10, kind: "data_sharing", label: "Sharing with lenders", scope: { lender_classes: ["Term loan lenders"] }, textId: 70, version: 2, givenOn: at(3), revokedOn: at(6), inForce: false },
  ]);
  for (const table of ["consents", "authorizations"]) {
    expect(fake.one(`${table}.select`).filters).toContainEqual(["match", { client_id: 7, contact_id: 4 }]);
  }
  expect(fake.one("authorization_texts.select").filters).toContainEqual(["in", "id", [70, 71]]);
});

test("a contact with nothing on record has an empty card, and no text is read", async () => {
  const fake = new FakeSupabase();
  fake.ok("consents.select", []);
  fake.ok("authorizations.select", []);
  fake.ok("contact_dnd.select", []);
  expect(await loadFundingConsents(fake.client() as never, 7, 4)).toEqual({ consents: [], authorizations: [], dnd: false });
  expect(fake.all("authorization_texts.select")).toEqual([]);
});

// EN901 (I1): the consent card's "revoked on" reads FR25 as inForce does: another fee's revocation leaves the fee agreement given
test("EN901 I1: another fee's revocation is not the fee agreement's", async () => {
  const fake = new FakeSupabase();
  const terms = { fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 };
  fake.ok("consents.select", []);
  fake.ok("authorizations.select", [
    { id: 20, contact_id: 4, opportunity_id: null, kind: "fee_terms", status: "granted", revokes_id: null, captured_at: at(1), scope: { fee_bp: 300, fee_basis: "funded_amount" }, text_id: 80 },
    { id: 21, contact_id: 4, opportunity_id: 8, kind: "fee_terms", status: "granted", revokes_id: null, captured_at: at(2), scope: terms, text_id: 81 },
    { id: 22, contact_id: 4, opportunity_id: null, kind: "fee_terms", status: "revoked", revokes_id: 20, captured_at: at(3), scope: { fee_bp: 300, fee_basis: "funded_amount" }, text_id: null },
  ]);
  fake.ok("authorization_texts.select", [{ id: 80, version: 1 }, { id: 81, version: 2 }]);
  fake.ok("contact_dnd.select", []);
  const card = await loadFundingConsents(fake.client() as never, 7, 4);
  expect(card.authorizations.map((a) => [a.id, a.revokedOn, a.inForce])).toEqual([[21, null, true], [20, at(3), false]]);
});
