// The partner agreement and W-9 end to end against the local Supabase (Task 94c; spec ledger design/partner-portal-spec.md §10): the starter
// templates, sending each through the e-sign to the partner's contact, "Sign the agreement" from the portal (a fresh signer link), the
// taxpayer ID through the portal's vault form, and the W-9 signed. Acceptance (1)–(4) on the app side; the database's own checks are in
// partner_documents.test.sql. The taxpayer ID used here (12-3456789) must never show up anywhere but the vault's sealed bytes.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[], n: 0 }));
vi.mock("@/lib/connectors/email", () => ({
  emailSenderFor: () => ({
    send: async (m: { to: string; subject: string; body: string }) => {
      mail.sent.push(m);
      mail.n += 1;
      return { providerId: `fake-${mail.n}` };
    },
  }),
}));
// the portal action's request: its headers and cookies, set per test
const request = vi.hoisted(() => ({ headers: new Headers(), cookie: "" }));
vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: (name: string) => (name === "partner_session" && request.cookie ? { name, value: request.cookie } : undefined) }),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

import { POST as signDocument } from "@/app/(public)/partners/[code]/documents/[kind]/sign/route";
import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { setPartnerCommission, updatePartnerPerson } from "@/lib/actions/partners";
import { addPartnerStarterDocuments, sendPartnerDocument } from "@/lib/actions/signing";
import { csrfFor } from "@/lib/partners/auth";
import { saveTaxpayerId } from "@/lib/partners/document-actions";
import { partnerDocuments } from "@/lib/partners/documents-portal";
import { newLinkToken } from "@/lib/proposals/token";
import { openVaultItem, saveVaultValue } from "@/lib/actions/vault";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const ORIGIN = new URL(process.env.APP_URL!).origin;
const TIN = "12-3456789";
const DIGITS = /3456789|345-6789|12-345/;
let fx: Fixture;
let owner: Member;
let clientId = 0;
let code = "";
let partnerId = 0;
const dana = newLinkToken();
const danaEmail = `dana-${stamp}@example.test`;
const logged: unknown[][] = [];

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
function as(cookie: string, origin: string | null = ORIGIN) {
  request.cookie = cookie;
  request.headers = new Headers({ "user-agent": "Integration browser" });
  if (origin) request.headers.set("origin", origin);
}
async function run<T>(action: () => Promise<T>): Promise<{ to: string } | T> {
  try {
    return await action();
  } catch (caught) {
    if ((caught as { to?: string }).to) return { to: (caught as { to: string }).to };
    throw caught;
  }
}
const post = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", "x-forwarded-for": "203.0.113.7", ...headers },
  });
};
const portalSign = (kind: string, fields: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN, cookie: `partner_session=${dana.token}` }) =>
  signDocument(post(`/partners/${code}/documents/${kind}/sign`, fields, headers), { params: Promise.resolve({ code, kind }) });
const signAt = async (token: string, fields: Record<string, string>) => {
  const ctx = { params: Promise.resolve({ token }) };
  await consentRoute(post(`/s/${token}/consent`, { consent: "on" }, { accept: "application/json" }), ctx);
  return signRoute(post(`/s/${token}/sign`, { consent: "on", method: "typed", ...fields }, { accept: "application/json" }), ctx);
};
const fieldId = async (requestId: number, label: string) =>
  ok(await admin.from("signing_fields").select("id").eq("request_id", requestId).eq("label", label).single(), "read a field").id;

beforeAll(async () => {
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const real = console[level].bind(console);
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args);
      real(...args);
    });
  }
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Partner Docs ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  await fx.ownAccount(clientId);
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: `office@docs-${stamp}.example` }).select("id"), "connect Gmail");
  owner = await fx.owner();
  session.client = owner.client;
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "Trifecta Funding", p_kind: "funding" }), "start the program");
  code = ok(await admin.from("partner_programs").select("code").eq("client_id", clientId).single(), "read the code").code;
  const made = ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: "Lakeshore", p_kind: "iso", p_person_name: "Dana Whitfield", p_email: danaEmail }), "add a partner") as {
    partner_id: number;
    user_id: number;
  };
  partnerId = made.partner_id;
  ok(await admin.from("partner_sessions").insert({ id_hash: dana.hash, client_id: clientId, partner_user_id: made.user_id, expires_at: new Date(Date.now() + 86_400_000).toISOString() }).select("client_id"), "sign Dana in");
});

afterAll(async () => {
  vi.restoreAllMocks();
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("nothing goes before the templates are chosen; the starter agreement and W-9 become the client's templates in one click", async () => {
  expect(await sendPartnerDocument({ client_id: clientId, partner_id: partnerId, kind: "agreement" })).toEqual({
    ok: false,
    error: "Choose the templates under Partner agreement and W-9 on Partners first.",
  });
  const made = await addPartnerStarterDocuments({ client_id: clientId });
  if (!made.ok) throw new Error(made.error);
  const program = ok(await admin.from("partner_programs").select("agreement_template_id, w9_template_id, unpaid_agreement_template_id").eq("client_id", clientId).single(), "read the program");
  expect(program).toEqual({ agreement_template_id: made.data.agreement, w9_template_id: made.data.w9, unpaid_agreement_template_id: made.data.unpaid_agreement });
  const templates = ok(await admin.from("signing_templates").select("name, title, roles").eq("client_id", clientId).order("id"), "read the templates");
  expect(templates.map((t) => [t.name, t.title])).toEqual([
    ["Partner agreement (starter)", "Partner agreement"],
    ["Partner agreement, no commission (starter)", "Partner agreement"],
    ["W-9 tax form (starter)", "W-9 tax form"],
  ]);
  // Task 92 C46: a second press adds nothing; only a slot with no live template gets a new starter, chosen as soon as it is made
  expect(made.data.added).toBe(3);
  expect(await addPartnerStarterDocuments({ client_id: clientId })).toEqual({ ok: true, data: { ...made.data, added: 0 } }); // Task 92-7: says nothing was added
  ok(await admin.from("signing_templates").update({ archived_at: new Date().toISOString() }).eq("id", made.data.w9).select("id"), "archive the W-9 template");
  const refilled = await addPartnerStarterDocuments({ client_id: clientId });
  if (!refilled.ok) throw new Error(refilled.error);
  expect(refilled.data.agreement).toBe(made.data.agreement);
  expect(refilled.data.unpaid_agreement).toBe(made.data.unpaid_agreement);
  expect(refilled.data.w9).not.toBe(made.data.w9);
  expect(refilled.data.added).toBe(1);
  expect(ok(await admin.from("signing_templates").select("id").eq("client_id", clientId).is("archived_at", null), "read the live templates")).toHaveLength(3);
});

test("the agreement goes to the partner's new contact by email, and the partner signs it from the portal (acceptance 1, 4)", async () => {
  // EN212b: no commission until an owner says so; Lakeshore earns it
  expect(ok(await admin.from("partners").select("earns_commission").eq("id", partnerId).single(), "read the partner").earns_commission).toBe(false);
  expect(await setPartnerCommission({ client_id: clientId, id: partnerId, earns_commission: true })).toEqual({ ok: true, data: { id: partnerId } });
  mail.sent.length = 0;
  const sent = await sendPartnerDocument({ client_id: clientId, partner_id: partnerId, kind: "agreement" });
  if (!sent.ok) throw new Error(sent.error);
  expect(sent.data.emailed).toBe(true);
  expect(mail.sent.map((m) => m.to)).toEqual([danaEmail]);
  expect(mail.sent[0]!.body).toMatch(/\/s\/[A-Za-z0-9_-]{43}/);
  const contact = ok(await admin.from("contacts").select("first_name, last_name, source, tags").eq("client_id", clientId).eq("email", danaEmail).single(), "read the contact");
  expect(contact).toEqual({ first_name: "Dana", last_name: "Whitfield", source: "Partner", tags: ["partner"] });
  expect((await partnerDocuments(code, dana.token))?.agreement.state).toBe("to_sign");
  expect(await sendPartnerDocument({ client_id: clientId, partner_id: partnerId, kind: "agreement" })).toMatchObject({ ok: false, error: expect.stringContaining("still waiting") });

  // "Sign the agreement": the app's Origin and the session's CSRF token, then a fresh link of her own
  expect((await portalSign("agreement", { csrf: csrfFor(dana.token) }, { origin: "https://evil.example", cookie: `partner_session=${dana.token}` })).status).toBe(403);
  expect((await portalSign("agreement", { csrf: "wrong" })).status).toBe(403);
  const opened = await portalSign("agreement", { csrf: csrfFor(dana.token) });
  expect(opened.status).toBe(303);
  const token = /^\/s\/([A-Za-z0-9_-]{43})$/.exec(opened.headers.get("location") ?? "")?.[1];
  expect(token).toBeDefined();
  const signed = await signAt(token!, { name: "Dana Whitfield", [`field-${await fieldId(sent.data.request_id, "Partner business name")}`]: "Lakeshore Capital LLC" });
  expect(signed.status).toBe(200);
  const docs = await partnerDocuments(code, dana.token);
  expect(docs?.agreement.state).toBe("signed");
  const request = ok(await admin.from("signing_requests").select("status, signed_document_id").eq("id", sent.data.request_id).single(), "read the request");
  expect(request.status).toBe("signed");
  const copy = ok(await admin.from("vault_documents").select("class, status").eq("id", request.signed_document_id!).single(), "read the signed copy");
  expect(copy).toEqual({ class: "contract", status: "stored" });
});

test("the W-9: the taxpayer ID goes into the vault through the portal, sealed, only once; then she signs (acceptance 2, 3, 4)", async () => {
  const sent = await sendPartnerDocument({ client_id: clientId, partner_id: partnerId, kind: "w9" });
  if (!sent.ok) throw new Error(sent.error);
  // the W-9 waits for the taxpayer ID
  expect((await portalSign("w9", { csrf: csrfFor(dana.token) })).headers.get("location")).toBe(`/partners/${code}/documents?error=closed`);

  as(dana.token, "https://evil.example");
  expect(await run(() => saveTaxpayerId(code, {}, form({ csrf: csrfFor(dana.token), tin_kind: "ein", tin: TIN })))).toEqual({
    error: "This page could not save your taxpayer ID. Reload it and try again.",
  });
  as(dana.token);
  const refused = await run(() => saveTaxpayerId(code, {}, form({ csrf: csrfFor(dana.token), tin_kind: "ein", tin: "12-34567" })));
  expect(refused).toEqual({ error: "Enter the 9 digits of the number.", field: "tin", kind: "ein" }); // the number is not given back
  expect(await run(() => saveTaxpayerId(code, {}, form({ csrf: csrfFor(dana.token), tin: TIN })))).toMatchObject({ field: "tin_kind" });
  expect(await run(() => saveTaxpayerId(code, {}, form({ csrf: csrfFor(dana.token), tin_kind: "ein", tin: TIN })))).toEqual({ to: `/partners/${code}/documents?saved=1` });

  const contactId = ok(await admin.from("partners").select("contact_id").eq("id", partnerId).single(), "read the partner").contact_id!;
  const value = ok(await admin.from("vault_values").select("id, kind, last4").eq("client_id", clientId).eq("contact_id", contactId).single(), "read the value");
  expect([value.kind, value.last4]).toEqual(["ein", "6789"]);
  // sealed under the vault's own context: the owner opens it through the vault (a reason, MFA in the last 5 minutes, logged)
  expect(await openVaultItem({ kind: "value", id: value.id, reason: "review", reason_text: "" })).toEqual({ ok: true, data: { value: "123456789" } });
  const log = ok(await admin.from("vault_access_log").select("action, user_id").eq("client_id", clientId).eq("item_kind", "value").eq("item_id", value.id).order("id"), "read the log");
  expect(log).toEqual([{ action: "upload", user_id: null }, { action: "reveal", user_id: owner.id }]);
  expect((await partnerDocuments(code, dana.token))?.tin).toBe("ein");
  expect(await run(() => saveTaxpayerId(code, {}, form({ csrf: csrfFor(dana.token), tin_kind: "ssn", tin: "123-45-6789" })))).toEqual({
    error: "A taxpayer ID is already on file. To change it, contact Trifecta Funding.",
  });

  // now she signs; an SSN-like text typed into a field is not kept (signing fields strip it)
  const opened = await portalSign("w9", { csrf: csrfFor(dana.token) });
  const token = /^\/s\/([A-Za-z0-9_-]{43})$/.exec(opened.headers.get("location") ?? "")?.[1];
  expect(token).toBeDefined();
  const fields = {
    name: "Dana Whitfield",
    [`field-${await fieldId(sent.data.request_id, "Name as shown on your income tax return")}`]: "Dana Whitfield",
    [`field-${await fieldId(sent.data.request_id, "Tax classification: individual, C corp, S corp, partnership, trust or LLC")}`]: "LLC (S)",
    [`field-${await fieldId(sent.data.request_id, "Address (number, street, and apt. or suite)")}`]: "100 Main St 123-45-6789",
    [`field-${await fieldId(sent.data.request_id, "City, state and ZIP code")}`]: "Miami, FL 33101",
  };
  expect((await signAt(token!, fields)).status).toBe(200);
  expect((await partnerDocuments(code, dana.token))?.w9?.state).toBe("signed");
  const values = ok(await admin.from("signing_fields").select("value").eq("request_id", sent.data.request_id), "read the fields");
  expect(values.some((f) => /123-45-6789|3456789/.test(f.value ?? ""))).toBe(false);
});

test("the taxpayer ID is in no email, log, event, alert, timeline or audit row (acceptance 3)", async () => {
  expect(mail.sent.some((m) => DIGITS.test(`${m.subject} ${m.body}`))).toBe(false);
  expect(logged.some((args) => DIGITS.test(JSON.stringify(args)))).toBe(false);
  const texts = await Promise.all([
    admin.from("audit_log").select("before, after").eq("client_id", clientId),
    admin.from("activities").select("body").eq("client_id", clientId),
    admin.from("notifications").select("text").eq("client_id", clientId),
    admin.from("messages").select("subject, body").eq("client_id", clientId),
  ]);
  for (const read of texts) {
    expect(read.error).toBeNull();
    expect(DIGITS.test(JSON.stringify(read.data))).toBe(false);
  }
  const audit = ok(await admin.from("audit_log").select("action, after").eq("client_id", clientId).eq("action", "partner.tin_saved"), "read the audit");
  expect(audit).toEqual([{ action: "partner.tin_saved", after: { kind: "ein" } }]);
});

// Task 94c fix round 2 (re-review R1, R2)
test("a partner on no commission gets the no-commission agreement when only that template is chosen, and its own file is the one checked (R1)", async () => {
  const program = ok(await admin.from("partner_programs").select("agreement_template_id, w9_template_id, unpaid_agreement_template_id").eq("client_id", clientId).single(), "read the program");
  ok(await admin.from("partner_programs").update({ agreement_template_id: null, w9_template_id: null }).eq("client_id", clientId).select("id"), "choose only the no-commission agreement");
  const made = ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: "Meridian", p_kind: "accountant", p_person_name: "Priya Raman", p_email: `priya-${stamp}@example.test` }), "add") as {
    partner_id: number;
  };
  const unpaid = ok(await admin.from("signing_templates").select("original_sha256").eq("id", program.unpaid_agreement_template_id!).single(), "read the hash").original_sha256;
  // the no-commission template's own file is checked: a changed hash on it refuses the send
  ok(await admin.from("signing_templates").update({ original_sha256: "\\x" + "00".repeat(32) }).eq("id", program.unpaid_agreement_template_id!).select("id"), "break the hash");
  expect(await sendPartnerDocument({ client_id: clientId, partner_id: made.partner_id, kind: "agreement" })).toEqual({
    ok: false,
    error: "This template's document changed since it was saved. Ask an owner or admin to save the template again.",
  });
  ok(await admin.from("signing_templates").update({ original_sha256: unpaid }).eq("id", program.unpaid_agreement_template_id!).select("id"), "put the hash back");
  mail.sent.length = 0;
  const sent = await sendPartnerDocument({ client_id: clientId, partner_id: made.partner_id, kind: "agreement" });
  if (!sent.ok) throw new Error(sent.error);
  const request = ok(await admin.from("signing_requests").select("template_id, expires_in_days").eq("id", sent.data.request_id).single(), "read the request");
  expect(request.template_id).toBe(program.unpaid_agreement_template_id);
  ok(await admin.from("partner_programs").update({ agreement_template_id: program.agreement_template_id, w9_template_id: program.w9_template_id }).eq("client_id", clientId).select("id"), "choose all three again");

  // R2 (b): she signs the agreement without pay; the partner then earns commission: the agreement with commission can go
  const token = /\/s\/([A-Za-z0-9_-]{43})/.exec(mail.sent.find((m) => m.to === `priya-${stamp}@example.test`)!.body)![1]!;
  expect((await signAt(token, { name: "Priya Raman", [`field-${await fieldId(sent.data.request_id, "Partner business name")}`]: "Meridian Books LLC" })).status).toBe(200);
  expect(await setPartnerCommission({ client_id: clientId, id: made.partner_id, earns_commission: true })).toEqual({ ok: true, data: { id: made.partner_id } });
  const again = await sendPartnerDocument({ client_id: clientId, partner_id: made.partner_id, kind: "agreement" });
  if (!again.ok) throw new Error(again.error);
  expect(ok(await admin.from("signing_requests").select("template_id").eq("id", again.data.request_id).single(), "read the new request").template_id).toBe(program.agreement_template_id);
});

test("a signed agreement goes again to the new person after the sign-in email changes (R2 a)", async () => {
  const person = ok(await admin.from("partner_users").select("id").eq("partner_id", partnerId).single(), "read the person");
  expect(await updatePartnerPerson({ client_id: clientId, id: person.id, name: "Sam Ortiz", email: `sam-${stamp}@example.test` })).toEqual({ ok: true, data: { id: person.id } });
  const sent = await sendPartnerDocument({ client_id: clientId, partner_id: partnerId, kind: "agreement" });
  if (!sent.ok) throw new Error(sent.error);
  const signer = ok(await admin.from("signing_signers").select("email").eq("request_id", sent.data.request_id).eq("position", 1).single(), "read the signer");
  expect(signer.email).toBe(`sam-${stamp}@example.test`);
});

// Task 92 C43: the portal's Sign and taxpayer ID posts are limited per session (10 in 15 minutes)
test("a session gets 10 Sign or taxpayer ID posts in 15 minutes, then is asked to wait (C43)", async () => {
  const sam = newLinkToken();
  const person = ok(await admin.from("partner_users").select("id").eq("partner_id", partnerId).single(), "read the person");
  ok(await admin.from("partner_sessions").insert({ id_hash: sam.hash, client_id: clientId, partner_user_id: person.id, expires_at: new Date(Date.now() + 86_400_000).toISOString() }).select("client_id"), "sign Sam in");
  const headers = { origin: ORIGIN, cookie: `partner_session=${sam.token}` };
  for (let i = 0; i < 10; i++) expect((await portalSign("agreement", { csrf: csrfFor(sam.token) }, headers)).headers.get("location")).toMatch(/^\/s\//);
  expect((await portalSign("agreement", { csrf: csrfFor(sam.token) }, headers)).headers.get("location")).toBe(`/partners/${code}/documents?error=busy`);
  as(sam.token);
  expect(await run(() => saveTaxpayerId(code, {}, form({ csrf: csrfFor(sam.token), tin_kind: "ein", tin: TIN })))).toEqual({ error: "Too many tries. Wait 15 minutes and try again." });
});

// Task 92-6 fix round 1 (review I1, m2)
test("a partner whose file already holds their SSN links it by typing it, then signs the W-9 (I1); an ITIN typed as an SSN is refused in words (m2)", async () => {
  const email = `rosa-${stamp}@example.test`;
  const made = ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: "Northgate", p_kind: "past_client", p_person_name: "Rosa Diaz", p_email: email }), "add") as {
    partner_id: number;
    user_id: number;
  };
  expect(await setPartnerCommission({ client_id: clientId, id: made.partner_id, earns_commission: true })).toEqual({ ok: true, data: { id: made.partner_id } });
  // a past funding client: her contact and the SSN from her application are already in the file
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Rosa", email, source: "Website" }).select("id").single(), "make her contact").id;
  expect(await saveVaultValue({ client_id: clientId, contact_id: contactId, kind: "ssn", value: "234-56-7890" })).toEqual({ ok: true, data: { last4: "7890" } });
  const sent = await sendPartnerDocument({ client_id: clientId, partner_id: made.partner_id, kind: "w9" });
  if (!sent.ok) throw new Error(sent.error);
  const rosa = newLinkToken();
  ok(await admin.from("partner_sessions").insert({ id_hash: rosa.hash, client_id: clientId, partner_user_id: made.user_id, expires_at: new Date(Date.now() + 86_400_000).toISOString() }).select("client_id"), "sign Rosa in");
  expect((await partnerDocuments(code, rosa.token))?.tin).toBeNull();

  as(rosa.token);
  const save = (tin: string) => run(() => saveTaxpayerId(code, {}, form({ csrf: csrfFor(rosa.token), tin_kind: "ssn", tin })));
  expect(await save("912-34-5678")).toEqual({ error: "That is not a valid SSN. Check the number.", field: "tin", kind: "ssn" });
  expect(await save("234-56-1111")).toEqual({ error: "A different SSN is on file for you. To change it, contact Trifecta Funding." });
  expect(await save("234-56-7890")).toEqual({ to: `/partners/${code}/documents?saved=1` });
  expect((await partnerDocuments(code, rosa.token))?.tin).toBe("ssn");
  const opened = await portalSign("w9", { csrf: csrfFor(rosa.token) }, { origin: ORIGIN, cookie: `partner_session=${rosa.token}` });
  expect(opened.headers.get("location")).toMatch(/^\/s\/[A-Za-z0-9_-]{43}$/);
});
