// Every partner-portal refusal answers 4xx at once (Ruling EN211; Task 94c fix round 1). PostgREST reads a SQLSTATE of PT and three digits as
// the HTTP status to answer with, so the old PT001-PT006 made it answer 1-6: the caller waited about a minute, then got "fetch failed". Each
// refusal is called the way the app calls it (a member's session, or the service role for the portal) and must come back as a 400 with its
// code in under 5 seconds.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let owner: Member;
let funding = 0;
let bare = 0;
let other = 0;
let partnerId = 0;
let userId = 0;
const hash = () => `\\x${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`;

async function refused(call: () => PromiseLike<{ error: { code?: string } | null; status: number }>, code: string) {
  const started = Date.now();
  const { error, status } = await call();
  expect({ code: error?.code, status, fast: Date.now() - started < 5_000 }).toEqual({ code, status: 400, fast: true });
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  const client = async (name: string, pack: string) =>
    ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${stamp}`, pack_key: pack }).select("id").single(), "make a client").id;
  funding = await client("Refusals Funding", "funding");
  bare = await client("Refusals No Program", "funding");
  other = await client("Refusals CRM", "crm");
  owner = await fx.owner();
  ok(await owner.client.rpc("partner_program_save", { p_client_id: funding, p_name: "Trifecta Funding", p_kind: "funding" }), "start the program");
  const made = ok(await owner.client.rpc("partner_add", { p_client_id: funding, p_name: "Lakeshore", p_kind: "iso", p_person_name: "Dana", p_email: `dana-${stamp}@example.test` }), "add") as {
    partner_id: number;
    user_id: number;
  };
  partnerId = made.partner_id;
  userId = made.user_id;
  ok(await owner.client.rpc("partner_add", { p_client_id: funding, p_name: "Meridian", p_kind: "iso", p_person_name: "Priya", p_email: `priya-${stamp}@example.test` }), "add a second");
});

afterAll(async () => {
  await fx?.cleanup();
});

test("staff refusals: not a funding client, no program yet, an email already used", async () => {
  await refused(() => owner.client.rpc("partner_program_save", { p_client_id: other, p_name: "X", p_kind: "funding" }), "PD005");
  await refused(() => owner.client.rpc("partner_add", { p_client_id: bare, p_name: "X", p_kind: "iso", p_person_name: "X", p_email: `x-${stamp}@example.test` }), "PD001");
  await refused(() => owner.client.rpc("partner_documents_save", { p_client_id: bare, p_agreement_template_id: null as unknown as number, p_w9_template_id: null as unknown as number }), "PD001");
  await refused(() => owner.client.rpc("partner_add", { p_client_id: funding, p_name: "Copy", p_kind: "iso", p_person_name: "X", p_email: `DANA-${stamp}@example.test` }), "PD006");
  await refused(() => owner.client.rpc("partner_user_update", { p_client_id: funding, p_user_id: userId, p_name: "Dana", p_email: `priya-${stamp}@example.test` }), "PD006");
});

test("documents: no template chosen, no W-9 without commission, a paused partner", async () => {
  const expires = new Date(Date.now() + 30 * 86_400_000).toISOString();
  await refused(() => owner.client.rpc("partner_document_send", { p_client_id: funding, p_partner_id: partnerId, p_kind: "agreement", p_expires_at: expires }), "PD003");
  await refused(() => owner.client.rpc("partner_document_send", { p_client_id: funding, p_partner_id: partnerId, p_kind: "w9", p_expires_at: expires }), "PD009");
  expect((await owner.client.rpc("partner_set_status", { p_client_id: funding, p_partner_id: partnerId, p_status: "paused" })).error).toBeNull();
  await refused(() => owner.client.rpc("partner_document_send", { p_client_id: funding, p_partner_id: partnerId, p_kind: "agreement", p_expires_at: expires }), "PD002");
  await refused(() => admin.rpc("partner_link_issue", { p_client_id: funding, p_user_id: userId, p_token_hash: hash(), p_actor: owner.id }), "PD002");
  expect((await owner.client.rpc("partner_set_status", { p_client_id: funding, p_partner_id: partnerId, p_status: "active" })).error).toBeNull();
});

test("commissions: no rate for a partner who earns none, no payout before the documents (Task 94d)", async () => {
  await refused(() => owner.client.rpc("commission_rule_save", { p_client_id: funding, p_partner_id: partnerId, p_kind: "flat", p_rate_bp: null as unknown as number, p_flat_cents: 30000 }), "PD010");
  const today = new Date().toISOString().slice(0, 10);
  await refused(() => owner.client.rpc("payout_record", { p_client_id: funding, p_partner_id: partnerId, p_line_ids: [1], p_total_cents: 100, p_paid_on: today, p_method: "check", p_reference: null as unknown as string }), "PD011");
});

test("the portal side: a 4th live link, a program whose pipeline is missing", async () => {
  for (let i = 0; i < 3; i += 1) ok(await admin.rpc("partner_link_issue", { p_client_id: funding, p_user_id: userId, p_token_hash: hash(), p_actor: owner.id }), "issue a link");
  await refused(() => admin.rpc("partner_link_issue", { p_client_id: funding, p_user_id: userId, p_token_hash: hash(), p_actor: owner.id }), "PD007");
  const { code } = ok(await admin.from("partner_programs").select("code").eq("client_id", funding).single(), "read the code");
  const { ref_code } = ok(await admin.from("partners").select("ref_code").eq("id", partnerId).single(), "read the link code");
  await refused(
    () =>
      admin.rpc("partner_referral_submit", {
        p_code: code,
        p_session_hash: null as unknown as string,
        p_ref_code: ref_code,
        p_referral: { first_name: "Maria", last_name: "Gonzalez", business_name: "Gonzalez Landscaping", email: `maria-${stamp}@example.test`, phone: "+13125550101", purpose: "Equipment" },
        p_consent: { version: "v2", sha256: "a".repeat(64), ip: "203.0.113.1", user_agent: "Test" },
        p_confirm_hash: hash(),
      }),
    "PD008",
  );
});
