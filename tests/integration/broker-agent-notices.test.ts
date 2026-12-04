// Broker P1 Task 8 (spec 6.3): the agents' outbox against the local Supabase. The engine tick sends a queued notice through the program
// client's own sender and marks it sent; with no sender the try is counted with its code, and the notice goes on a later tick.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { tick } from "./engine-fixture";
import { type MockResendAccount, type ResendMock, startResendMock } from "./mocks/resend";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const DOMAIN = `notices-${stamp}.example.test`;
let fx: Fixture;
let owner: Member;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let agentEmail = "";

async function referral(business: string): Promise<number> {
  const person = ok(await admin.from("partner_users").select("id, partner_id").eq("client_id", clientId).single(), "read the agent");
  return ok(await admin.from("referrals").insert({ client_id: clientId, partner_id: person.partner_id, partner_user_id: person.id, source: "form", first_name: "Dana",
    last_name: "Owner", business_name: business, purpose: "Equipment", outcome: "existing_contact", consent_version: "v2", consent_sha256: "a".repeat(64) }).select("id").single(), "a referral").id;
}
const notice = async (referralId: number) =>
  ok(await admin.from("partner_notices").select("kind, sent_at, tries, last_error").eq("referral_id", referralId).single(), "read the notice");

beforeAll(async () => {
  resend = await startResendMock();
  process.env.RESEND_BASE_URL = resend.url;
  account = resend.addAccount();
  account.domains.push({ id: randomUUID(), name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Notice Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  owner = await fx.owner();
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "Notice Funding", p_kind: "funding" }), "start the program");
  agentEmail = `lake-${stamp}@example.test`;
  ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: "Lakeshore", p_kind: "iso", p_person_name: "Lake Agent", p_email: agentEmail }), "add the agent");
});

afterAll(async () => {
  await fx?.cleanup();
  await resend?.close();
});

test("with no email sender the try is counted with its code; once one is connected, a tick sends it", async () => {
  const id = await referral("Copperline Bakery");
  expect(await notice(id)).toMatchObject({ kind: "received", sent_at: null, tries: 0 });
  await tick();
  expect(await notice(id)).toMatchObject({ sent_at: null, tries: 1, last_error: "NO_EMAIL_SENDER" });

  const secret = `conn_resend_${clientId}`;
  ok(await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: secret, p_secret: account.key }), "store the key");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "resend", status: "connected", account_ref: `office@${DOMAIN}`, vault_secret_name: secret }).select("id"), "connect Resend");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "send through Resend");
  await tick();
  const sent = await notice(id);
  expect(sent.sent_at).not.toBeNull();
  const mails = account.emails.filter((e) => e.to.includes(agentEmail));
  expect(mails.map((m) => m.subject)).toEqual(["We received your file: Copperline Bakery"]);
  expect(mails[0]!.text).toMatch(new RegExp(`/partners/[a-z0-9]+/files/${id}`));
  await tick();
  expect(account.emails.filter((e) => e.to.includes(agentEmail))).toHaveLength(1); // a sent notice never goes again
});
