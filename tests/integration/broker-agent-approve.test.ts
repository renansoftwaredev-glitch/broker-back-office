// Broker P1 Task 3 (spec 6.1 steps 3 and 4): an owner or admin approves or declines a waiting signup request on the Partners page.
// Approve adds the partner, emails the invite with a sign-in link and sends the partner agreement and the W-9; decline emails a short no.
// A request is decided once; staff cannot decide; the "Let agents sign up" switch is the owners' and admins'.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { type MockResendAccount, type ResendMock, startResendMock } from "./mocks/resend";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { decidePartnerApplication, setPartnerSignup } from "@/lib/actions/partners";
import { addPartnerStarterDocuments } from "@/lib/actions/signing";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const DOMAIN = `approve-${stamp}.example.test`;
let fx: Fixture;
let owner: Member;
let staff: Member;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let code = "";
let ip = 0;

const emailsTo = (to: string) => account.emails.filter((e) => e.to.includes(to));
async function waiting(email: string): Promise<number> {
  const sent = ok(await admin.rpc("partner_application_submit", { p_code: code, p_name: "Ann Agent", p_company: `Agent Co ${email.slice(0, 4)}`, p_email: email,
    p_phone: "+12125550100", p_ip: `198.51.100.${(ip += 1)}`, p_token_hash: `\\x${randomBytes(32).toString("hex")}` }), "submit");
  expect((sent as { result: string }).result).toBe("sent");
  const row = ok(await admin.from("partner_applications").select("id, token_hash").eq("client_id", clientId).eq("email", email).single(), "read the request");
  ok(await admin.rpc("partner_application_confirm", { p_code: code, p_token_hash: row.token_hash as string }), "confirm");
  return row.id;
}

beforeAll(async () => {
  resend = await startResendMock();
  process.env.RESEND_BASE_URL = resend.url;
  account = resend.addAccount();
  account.domains.push({ id: randomUUID(), name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Approve Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  await fx.ownAccount(clientId);
  const secret = `conn_resend_${clientId}`;
  ok(await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: secret, p_secret: account.key }), "store the key");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "resend", status: "connected", account_ref: `office@${DOMAIN}`, vault_secret_name: secret }).select("id"), "connect Resend");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "send through Resend");
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  session.client = owner.client;
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "Acme Funding", p_kind: "funding" }), "start the program");
  code = ok(await admin.from("partner_programs").select("code").eq("client_id", clientId).single(), "read the code").code;
  expect(await addPartnerStarterDocuments({ client_id: clientId })).toMatchObject({ ok: true });
});

afterAll(async () => {
  await fx?.cleanup();
  await resend?.close();
});

test("the switch: owners and admins turn agent signup on; staff cannot", async () => {
  session.client = staff.client;
  expect(await setPartnerSignup({ client_id: clientId, on: true })).toMatchObject({ ok: false });
  session.client = owner.client;
  expect(await setPartnerSignup({ client_id: clientId, on: true })).toEqual({ ok: true, data: { on: true } });
  expect(ok(await admin.from("partner_programs").select("self_signup").eq("client_id", clientId).single(), "read").self_signup).toBe(true);
});

test("approve: the partner is added, invited with a sign-in link, and sent the agreement and the W-9", async () => {
  const email = `ann-${stamp}@example.test`;
  const id = await waiting(email);
  session.client = staff.client;
  expect(await decidePartnerApplication({ client_id: clientId, id, approve: true })).toMatchObject({ ok: false });
  session.client = owner.client;
  const result = await decidePartnerApplication({ client_id: clientId, id, approve: true });
  expect(result).toEqual({ ok: true, data: { approved: true, email: "sent", documents: true } });
  const person = ok(await admin.from("partner_users").select("partner_id").eq("client_id", clientId).eq("email", email).single(), "read the person");
  const partner = ok(await admin.from("partners").select("kind, earns_commission, agreement_request_id, w9_request_id").eq("id", person.partner_id).single(), "read the partner");
  expect(partner).toMatchObject({ kind: "iso", earns_commission: true });
  expect(partner.agreement_request_id).not.toBeNull();
  expect(partner.w9_request_id).not.toBeNull();
  expect(emailsTo(email).map((m) => m.subject)).toContain("Acme Funding added you as a partner");
  expect(await decidePartnerApplication({ client_id: clientId, id, approve: false })).toEqual({ ok: false, error: "This request was already decided." });
});

test("decline: a short email and no partner", async () => {
  const email = `bea-${stamp}@example.test`;
  const id = await waiting(email);
  expect(await decidePartnerApplication({ client_id: clientId, id, approve: false })).toEqual({ ok: true, data: { approved: false, email: "sent", documents: false } });
  expect(emailsTo(email).map((m) => m.subject)).toEqual(["Your partner request"]);
  expect(ok(await admin.from("partner_users").select("id").eq("client_id", clientId).eq("email", email), "read")).toHaveLength(0);
});
