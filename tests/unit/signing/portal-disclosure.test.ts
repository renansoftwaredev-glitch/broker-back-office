import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, test } from "vitest";
import type { Database } from "@/lib/database.types";
import { DISCLOSURE_VERSION, disclosureSha256, disclosureText, PORTAL_DISCLOSURE_VERSION, portalDisclosureText } from "@/lib/signing/disclosure";
import type { SigningLink } from "@/lib/signing/link";
import { consentStep, portalDisclosure } from "@/lib/signing/steps";
import { scopedDb } from "@/lib/sync/scoped-db";
import { FakeSupabase } from "../actions/fake-supabase";

// C448 (Task F1-2f, EN707): portal signing records its own disclosure: its version and the SHA-256 of the lines step 5 shows, which name
// the business's email (the reply-to address signing's emails use) and its phone (the broker profile's, else the first location's, as the
// funding footer shows it). The signer link (/s/) keeps signing's own text.
const fake = new FakeSupabase();
const db = () => scopedDb(fake.client() as unknown as SupabaseClient<Database>, 7);
beforeEach(() => {
  fake.reset();
  fake.ok("messaging_settings.select", { email_provider: "gmail" });
  fake.ok("connections.select", { status: "connected", account_ref: "office@example.test" });
});

test("C448: the portal's disclosure is version 3 with the reply-to address and the broker profile's phone, else the first location's", async () => {
  fake.ok("broker_profiles.select", { legal_name: null, dba: null, address: null, phone: "+14075550100" });
  fake.ok("locations.select", { phone: "+13055550199" });
  expect(await portalDisclosure(db(), "Trifecta Funding")).toEqual({
    version: PORTAL_DISCLOSURE_VERSION,
    lines: portalDisclosureText({ name: "Trifecta Funding", email: "office@example.test", phone: "(407) 555-0100" }),
  });
  fake.ok("broker_profiles.select", { legal_name: null, dba: null, address: null, phone: null });
  expect((await portalDisclosure(db(), "Trifecta Funding")).lines[3]).toBe(
    "To withdraw your agreement or to change the email address Trifecta Funding has for you, email office@example.test or call (305) 555-0199.",
  );
  fake.ok("locations.select", null);
  fake.ok("connections.select", null);
  expect((await portalDisclosure(db(), "Trifecta Funding")).lines[3]).toMatch(/, reply to the email that brought you this link\.$/);
});

test("C448: consentStep records the disclosure it is given, its version and SHA-256; with none, signing's own", async () => {
  const link = { signerId: 6, hash: "\\x01", business: "Trifecta Funding" } as unknown as SigningLink;
  const who = { ip: "203.0.113.9", userAgent: "Portal" };
  const lines = portalDisclosureText({ name: "Trifecta Funding", email: "office@example.test", phone: "" });
  expect(await consentStep(db(), link, who, { version: PORTAL_DISCLOSURE_VERSION, lines })).toBeNull();
  expect(fake.one("rpc.signing_consent").payload).toMatchObject({ p_disclosure_version: 3, p_disclosure_sha256: `\\x${disclosureSha256(lines)}` });
  fake.calls = [];
  expect(await consentStep(db(), link, who)).toBeNull();
  expect(fake.one("rpc.signing_consent").payload).toMatchObject({
    p_disclosure_version: DISCLOSURE_VERSION,
    p_disclosure_sha256: `\\x${disclosureSha256(disclosureText({ name: "Trifecta Funding", replyTo: "office@example.test" }))}`,
  });
});
