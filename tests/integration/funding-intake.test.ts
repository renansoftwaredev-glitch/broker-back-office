// The online application and the portal's routes end to end against the local Supabase (Task F1-2a, funding spec §11, §13, §15.5, §21):
// step 1's send route, which answers "Check your email" for everyone (EN662, I-1 option B: a new email, an email on file, Save and finish
// later and the honeypot alike, and no token to the browser that submitted): a new person's continue email goes to the typed address, an
// email on file gets it at the address on file (C1); the honeypot and the limit (by /64 for IPv6, EN661 m-5); the two system emails sent by
// the engine's tick through a fake email sender, each with its own token that opens the portal while the earlier emailed one still works,
// and never a staff task (R4, I2); Email me a new link from an expired token; the secure details sealed server-side and never logged (G4);
// and step 2's answers.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

import { POST as sendRoute } from "@/app/(public)/apply/[client]/send/route";
import { POST as answersRoute } from "@/app/(public)/d/[token]/answers/route";
import { POST as detailsRoute } from "@/app/(public)/d/[token]/details/route";
import { POST as newLinkRoute } from "@/app/(public)/d/[token]/new-link/route";
import { POST as preferencesRoute } from "@/app/(public)/d/[token]/preferences/route";
import { intakePage } from "@/lib/funding/intake-server";
import { clientPhase, fileStagePhase } from "@/lib/funding/phases";
import { fromBase64, unseal } from "@/lib/vault/crypto";
import { valueContext } from "@/lib/vault/files";
import { scopedDb } from "@/lib/sync/scoped-db";
import { portalView, resolveDocumentLink } from "@/lib/vault/link";
import { openDataKey } from "@/lib/vault/server";
import { Fixture, localAdmin, ok, superuserExec, superuserQuery } from "./db";
import { fakeEmail, tick } from "./engine-fixture";
import MORE from "../fixtures/funding/step2-more.json";

const APP = "http://localhost:3100";
const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const slug = `intake-${stamp}`;
let fx: Fixture;
let clientId = 0;
let firstToken = "";
let portalLink = 0;

const sha = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
const TOKEN_IN = new RegExp(`${APP.replaceAll(".", "\\.")}/d/([A-Za-z0-9_-]{43})`);

// Step 1 as the public page's form posts it, from its own origin
function step1(fields: Record<string, string>, { ip = "198.51.100.1", origin = APP } = {}) {
  const body = new URLSearchParams(fields).toString();
  const request = new Request(`${APP}/apply/${slug}/send`, {
    method: "POST",
    body,
    headers: { origin, "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "x-forwarded-for": ip, "user-agent": "Integration" },
  });
  return sendRoute(request, { params: Promise.resolve({ client: slug }) });
}
const PERSON = { first_name: "Nina", last_name: "Novak", email: "nina.novak@example.test", phone: "(212) 555-0142", ownership_percent: "80", texts: "on" };

const json = (path: string, body: unknown) => {
  const text = JSON.stringify(body);
  return new Request(`${APP}${path}`, { method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) } });
};
const contacts = async () => ok(await admin.from("contacts").select("id, first_name, last_name, email, phone").eq("client_id", clientId).order("id"), "read the contacts");
const messages = async () =>
  ok(await admin.from("client_messages").select("id, template, approval, status, reason_code, task_id, message_id").eq("client_id", clientId).order("id"), "read the queued messages");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  fx = await Fixture.create(admin);
  const client = await fx.client(`Intake-${stamp}`, { connect: false });
  clientId = client.id;
  ok(await admin.from("clients").update({ pack_key: "funding", booking_slug: slug }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId); // its plan holds the lender hub
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "email through Gmail");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "a pipeline").id;
  ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new_application", name: "New Application" }).select("id"), "its first stage");
  ok(await admin.from("broker_profiles").insert({ client_id: clientId, legal_name: "Intake Funding LLC", address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" }).select("id"), "the broker profile");
});
const FOOTER = "Intake Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100";
afterAll(async () => {
  await fx?.cleanup();
  vi.unstubAllEnvs();
});

// C450 (Task F1-2f, §11.5): the page's facts carry the business's phone, so "Too many tries" can say "call us at (phone)"
test("C450: the application page's facts carry the business's phone, as its footer shows it", async () => {
  expect(await intakePage(slug)).toMatchObject({ business: `Intake-${stamp}`, footer: FOOTER, phone: "(407) 555-0100" });
});

test("EN662: a new person is told to check their email; the continue email goes to the typed address, and its token opens the portal", async () => {
  const response = await step1(PERSON);
  expect([response.status, response.headers.get("location"), response.headers.get("cache-control")]).toEqual([303, `/apply/${slug}?sent=1`, "no-store"]);
  const [person] = await contacts();
  expect(await contacts()).toEqual([{ id: person!.id, first_name: "Nina", last_name: "Novak", email: "nina.novak@example.test", phone: "+12125550142" }]);
  expect(await messages()).toEqual([expect.objectContaining({ template: "application_continue", approval: "system", status: "queued" })]);
  // the browser that submitted holds no token: the file's link has none until its email is sent
  expect(superuserQuery(`select count(*)::int as n from private.document_link_tokens t join public.document_links l on l.id = t.link_id where l.contact_id = ${person!.id}`)).toEqual([{ n: 0 }]);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => [m.to, m.subject])).toEqual([["nina.novak@example.test", `Continue your application with Intake-${stamp}`]]);
  firstToken = email.sent[0]!.body.match(TOKEN_IN)![1]!;
  const link = await resolveDocumentLink(admin, firstToken);
  expect(link).toMatchObject({ clientId, contactId: person!.id, business: `Intake-${stamp}` });
  portalLink = link!.linkId;
  // EN153: the database holds only the token's hash
  expect(superuserQuery(`select reason from private.document_link_tokens where token_hash = '\\x${sha(firstToken)}'::bytea`)).toEqual([{ reason: "continue" }]);
});

test("C1: an email already on file gets Check your email, no token, nothing written on the contact; the tick emails the address on file", async () => {
  const before = await contacts();
  const response = await step1({ ...PERSON, first_name: "Mallory", email: "NINA.NOVAK@example.test", phone: "(212) 555-0666" }, { ip: "198.51.100.2" });
  expect([response.status, response.headers.get("location")]).toEqual([303, `/apply/${slug}?sent=1`]);
  expect(await contacts()).toEqual(before); // no second contact, and the one on file unchanged
  expect((await messages()).filter((m) => m.status === "queued")).toEqual([expect.objectContaining({ template: "application_continue", approval: "system" })]);

  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]).toMatchObject({ to: "nina.novak@example.test", subject: `Continue your application with Intake-${stamp}` });
  const token = email.sent[0]!.body.match(TOKEN_IN)?.[1];
  expect(token).toBeDefined();
  expect(email.sent[0]!.body.endsWith(`

${FOOTER}`)).toBe(true); // §9: the footer, once
  expect(token).not.toBe(firstToken);
  // R4: sent, never a staff task; the stored copy never holds the token
  expect(await messages()).toEqual(Array(2).fill(expect.objectContaining({ template: "application_continue", status: "sent", task_id: null })));
  const message = (await messages()).at(-1);
  const stored = ok(await admin.from("messages").select("body").eq("id", message!.message_id!).single(), "read the stored copy").body;
  expect(stored).toContain("[your link]");
  expect(stored).not.toContain(token!);
  // I2: the emailed token opens the same portal, and the earlier emailed one still does (both reached only the inbox, EN662)
  expect((await resolveDocumentLink(admin, firstToken))?.linkId).toBe(portalLink);
  expect((await resolveDocumentLink(admin, token!))?.linkId).toBe(portalLink);
  expect(superuserQuery(`select reason from private.document_link_tokens where token_hash = '\\x${sha(token!)}'::bytea`)).toEqual([{ reason: "continue" }]);
});

test("a filled honeypot is answered as Check your email, with nothing saved or counted", async () => {
  const hits = () => (superuserQuery(`select count(*)::int as n from private.funding_intake_hits where client_id = ${clientId}`)[0] as { n: number }).n;
  const counted = hits();
  const response = await step1({ ...PERSON, email: "bot@example.test", trap: "http://spam.example" }, { ip: "198.51.100.3" });
  expect([response.status, response.headers.get("location")]).toEqual([303, `/apply/${slug}?sent=1`]);
  expect((await contacts()).some((c) => c.email === "bot@example.test")).toBe(false);
  expect(hits()).toBe(counted);
});

test("the sixth try in an hour from one IP is Too many tries; another origin is refused before anything", async () => {
  const answers: string[] = [];
  for (let i = 0; i < 6; i++) answers.push((await step1({ ...PERSON, email: `try${i}@example.test` }, { ip: "198.51.100.4" })).headers.get("location")!);
  expect(answers.at(-1)).toBe(`/apply/${slug}?busy=1`);
  expect(answers.slice(0, 5)).toEqual(Array(5).fill(`/apply/${slug}?sent=1`));
  const elsewhere = await step1({ ...PERSON, email: "elsewhere@example.test" }, { ip: "198.51.100.5", origin: "https://evil.example" });
  expect(elsewhere.status).toBe(404);
  expect((await contacts()).some((c) => c.email === "elsewhere@example.test")).toBe(false);
});

test("EN661 m-5: an IPv6 caller is counted by its /64, so new addresses in one block do not reset the limit; the evidence keeps the address", async () => {
  const answers: string[] = [];
  for (let i = 1; i <= 6; i++) answers.push((await step1({ ...PERSON, email: `v6-${i}@example.test` }, { ip: `2001:db8:1:2::${i}` })).headers.get("location")!);
  expect(answers.slice(0, 5)).toEqual(Array(5).fill(`/apply/${slug}?sent=1`));
  expect(answers.at(-1)).toBe(`/apply/${slug}?busy=1`);
  expect((await step1({ ...PERSON, email: "v6-other@example.test" }, { ip: "2001:db8:1:3::1" })).headers.get("location")).toBe(`/apply/${slug}?sent=1`); // another /64
  const [evidence] = superuserQuery(
    `select c.evidence from public.consents c join public.contacts k on k.id = c.contact_id where k.client_id = ${clientId} and k.email = 'v6-1@example.test' limit 1`,
  ) as { evidence: string }[];
  expect(evidence!.evidence).toContain("ip 2001:db8:1:2::1,");
});

test("EN662 (I-1 option B): one answer, to the byte, for a new email, an email on file, Save and finish later and the honeypot", async () => {
  const cases = [
    { ...PERSON, email: "brand-new@example.test" },
    { ...PERSON, email: "try0@example.test" }, // on file since the limit test
    { ...PERSON, email: "saver@example.test", save: "on" },
    { ...PERSON, email: "bot2@example.test", trap: "http://spam.example" },
  ];
  const answers: unknown[] = [];
  for (const [i, fields] of cases.entries()) {
    const r = await step1(fields, { ip: `198.51.100.${20 + i}` });
    answers.push({ status: r.status, location: r.headers.get("location"), cache: r.headers.get("cache-control"), type: r.headers.get("content-type"), body: await r.text() });
  }
  expect(answers).toEqual(Array(4).fill({ status: 303, location: `/apply/${slug}?sent=1`, cache: "no-store", type: null, body: "" }));
});

test("Email me a new link from an expired token: the new-link email to the address on file, with a token that opens the portal", async () => {
  superuserExec(`update private.document_link_tokens set expires_at = now() - interval '1 minute' where token_hash = '\\x${sha(firstToken)}'::bytea`);
  expect(await resolveDocumentLink(admin, firstToken)).toBeNull();
  const answer = await newLinkRoute(new Request(`${APP}/d/${firstToken}/new-link`, { method: "POST" }), { params: Promise.resolve({ token: firstToken }) });
  expect([answer.status, await answer.json()]).toEqual([200, { ok: true }]);
  const unknown = await newLinkRoute(new Request(`${APP}/d/x/new-link`, { method: "POST" }), { params: Promise.resolve({ token: "A".repeat(43) }) });
  expect([unknown.status, await unknown.json()]).toEqual([200, { ok: true }]); // the same answer either way

  const email = fakeEmail();
  const nina = () => email.sent.filter((m) => m.to === "nina.novak@example.test");
  // the limit tests above queued the continue emails of their own new people: a tick sends 10 at most
  for (let i = 0; i < 5 && nina().length === 0; i++) await tick({ providers: { email: email.sender } });
  expect(nina().map((m) => [m.to, m.subject])).toEqual([["nina.novak@example.test", `Your new link from Intake-${stamp}`]]);
  expect(nina()[0]!.body.endsWith(`

${FOOTER}`)).toBe(true);
  firstToken = nina()[0]!.body.match(TOKEN_IN)![1]!;
  expect(await resolveDocumentLink(admin, firstToken)).not.toBeNull();
});

test("the secure details are sealed server-side, answered as the last 4, and never logged", async () => {
  const logs = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level)); // EN661 m-6: every level
  const link = (await resolveDocumentLink(admin, firstToken))!;
  const response = await detailsRoute(json(`/d/${firstToken}/details`, { ssn: "123-45-6789" }), { params: Promise.resolve({ token: firstToken }) });
  expect([response.status, await response.json()]).toEqual([200, { values: [{ kind: "ssn", last4: "6789", onFile: false }] }]);
  const [sealed] = superuserQuery(
    `select encode(s.ciphertext, 'base64') as c, encode(s.wrapped_key, 'base64') as w, s.kek_version as v from public.vault_values x
     join private.vault_secrets s on s.value_id = x.id where x.client_id = ${clientId} and x.contact_id = ${link.contactId} and x.kind = 'ssn'`,
  ) as { c: string; w: string; v: string }[];
  const key = await openDataKey(fromBase64(sealed!.w), sealed!.v);
  expect(new TextDecoder().decode(await unseal(key, fromBase64(sealed!.c), valueContext(clientId, link.contactId, "ssn")))).toBe("123456789");
  const again = await detailsRoute(json(`/d/${firstToken}/details`, { ssn: "234-56-7890" }), { params: Promise.resolve({ token: firstToken }) });
  expect(await again.json()).toEqual({ values: [{ kind: "ssn", last4: "7890", onFile: true }] }); // C1: on file, so it waits for review
  const bad = await detailsRoute(json(`/d/${firstToken}/details`, { ein: "12" }), { params: Promise.resolve({ token: firstToken }) });
  expect([bad.status, await bad.json()]).toEqual([400, { error: "invalid", fields: ["ein"] }]);
  for (const log of logs) {
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/123456789|123-45-6789|234-56-7890/);
    log.mockRestore();
  }
});

test("step 2's answers are saved on the file; an answer the page would refuse is invalid", async () => {
  const link = (await resolveDocumentLink(admin, firstToken))!;
  const answers = { legal_name: "Novak Bakery LLC", entity_type: "LLC", industry: "Bakery", state: "FL", started: "2023-09", monthly_sales_cents: 4_200_000, credit_range: "700-749", ...MORE };
  const response = await answersRoute(json(`/d/${firstToken}/answers`, { step: 2, answers }), { params: Promise.resolve({ token: firstToken }) });
  expect([response.status, await response.json()]).toEqual([200, { ok: true }]);
  const deal = ok(await admin.from("opportunities").select("name, custom").eq("id", link.opportunityId!).single(), "read the deal");
  expect(deal).toMatchObject({ name: "Novak Bakery LLC", custom: { state: "FL", business_started_on: "2023-09-01", monthly_revenue_stated: 4_200_000 } });
  // Task F2-C1 (§6.2): the new answers on the deal and the company the step made
  expect(deal.custom).toMatchObject({ annual_revenue_stated: 50_400_000, property_type: "Rent", property_current: true, seasonal_business: false, existing_advances: 0 });
  const firm = ok(await admin.from("contacts").select("companies(name, domain, custom)").eq("id", link.contactId).single(), "read the company");
  expect(firm.companies).toMatchObject({ name: "Novak Bakery LLC", domain: null, custom: { business_street: "12 Harbor Way", business_city: "Tampa", business_state: "FL", business_zip: "33602", incorporation_state: "FL" } });
  const refused = await answersRoute(json(`/d/${firstToken}/answers`, { step: 2, answers: { ...answers, state: "XX" } }), { params: Promise.resolve({ token: firstToken }) });
  expect([refused.status, (await refused.json()).error]).toEqual([400, "invalid"]);
});

test("the portal's reads: the application unfinished with its answers so far, which numbers are on file (never them), the footer", async () => {
  const link = (await resolveDocumentLink(admin, firstToken))!;
  const view = await portalView(scopedDb(admin, clientId), link, firstToken);
  expect(view).toMatchObject({
    source: "online_application",
    application: {
      asked: true,
      signed: false,
      answers: {
        legal_name: "Novak Bakery LLC", dba: null, entity_type: "LLC", industry: "Bakery", state: "FL", started: "2023-09", monthly_sales_cents: 4_200_000,
        existing_advances: 0, credit_range: "700-749", amount_cents: null, use_of_funds: null, needed_by: null, product: null,
        // Task F2-C1: the new answers so far, to show again on step 2
        business_street: "12 Harbor Way", business_city: "Tampa", business_zip: "33602", incorporation_state: "FL", annual_sales_cents: 50_400_000, property_type: "Rent",
        property_current: true, seasonal: false, website: null, location_phone: null, advances: [], home_street: null,
      },
    },
    details: { asked: true, done: false, onFile: { ssn: true, itin: false, dob: false, ein: false } },
    footer: FOOTER,
  });
  expect(JSON.stringify(view)).not.toMatch(/6789|7890/); // no number, not even its last 4
});

// Task F2-D (funding F-2 spec §7.2, §7.6): step 2's loans or advances are rows of the link's own deal, the client's; another deal of the
// same contact gets none, a row staff added stays, and the portal shows step 2's own rows again
test("F2-D: the answers route saves the advances only to its own deal, as the client's rows", async () => {
  const STAFF = "00000000-0000-4000-8000-000000000001"; // created_by has no foreign key: the record outlives the account
  const link = (await resolveDocumentLink(admin, firstToken))!;
  const deal = ok(await admin.from("opportunities").select("pipeline_id, stage_id").eq("id", link.opportunityId!).single(), "read the deal");
  const other = ok(
    await admin.from("opportunities").insert({ client_id: clientId, contact_id: link.contactId, name: "Novak second file", pipeline_id: deal.pipeline_id, stage_id: deal.stage_id }).select("id").single(),
    "another deal of the contact",
  ).id;
  // members add rows through the deal page; the service role only reads them (the portal), so the superuser seeds this one
  superuserExec(
    `insert into public.funding_advances (client_id, opportunity_id, lender_name, payment_cents, payment_every, source, as_of, created_by) values (${clientId}, ${link.opportunityId}, 'CEDAR FUNDING', 21000, 'daily', 'statements', '2026-10-28', '${STAFF}')`,
  );
  const answers = {
    legal_name: "Novak Bakery LLC", entity_type: "LLC", industry: "Bakery", state: "FL", started: "2023-09", monthly_sales_cents: 4_200_000, credit_range: "700-749", ...MORE,
    has_advances: true, advances: [{ lender: "Summit Ridge Capital", balance_cents: 1_420_000, payment_cents: 38_900, payment_every: "daily" }, { lender: "Cedar Funding", balance_cents: 500_000, payment_cents: null, payment_every: null }],
  };
  const response = await answersRoute(json(`/d/${firstToken}/answers`, { step: 2, answers }), { params: Promise.resolve({ token: firstToken }) });
  expect([response.status, await response.json()]).toEqual([200, { ok: true }]);
  const rows = ok(await admin.from("funding_advances").select("opportunity_id, lender_name, balance_cents, source, created_by").eq("client_id", clientId).order("id"), "read the advances");
  expect(rows).toEqual([
    { opportunity_id: link.opportunityId, lender_name: "CEDAR FUNDING", balance_cents: null, source: "statements", created_by: STAFF },
    { opportunity_id: link.opportunityId, lender_name: "Summit Ridge Capital", balance_cents: 1_420_000, source: "client", created_by: null },
    { opportunity_id: link.opportunityId, lender_name: "Cedar Funding", balance_cents: 500_000, source: "client", created_by: null },
  ]);
  expect(rows.some((r) => r.opportunity_id === other)).toBe(false);
  const deals = ok(await admin.from("opportunities").select("id, custom").in("id", [link.opportunityId!, other]).order("id"), "read the deals");
  expect(deals.map((d) => [(d.custom as Record<string, unknown>).existing_advances ?? null, Object.hasOwn(d.custom as object, "advances_stated")])).toEqual([[2, false], [null, false]]);
  const view = await portalView(scopedDb(admin, clientId), link, firstToken);
  expect(view.application.answers.advances).toEqual(answers.advances);
  // a No takes back step 2's rows, never staff's
  const no = await answersRoute(json(`/d/${firstToken}/answers`, { step: 2, answers: { ...answers, has_advances: false, advances: [] } }), { params: Promise.resolve({ token: firstToken }) });
  expect(no.status).toBe(200);
  expect(ok(await admin.from("funding_advances").select("lender_name").eq("client_id", clientId), "read the advances")).toEqual([{ lender_name: "CEDAR FUNDING" }]);
  superuserExec(`delete from public.funding_advances where client_id = ${clientId}`);
  ok(await admin.from("opportunities").delete().eq("id", other).select("id"), "clean up the other deal");
});

// Task F2-C1 (§6.2): step 4 saves the applicant's home address on the link's own contact; the portal shows it again
test("F2-C1: step 4's home address is saved on the link's contact and read back; a bad ZIP is invalid", async () => {
  const link = (await resolveDocumentLink(admin, firstToken))!;
  const home = { home_street: "8 Palm Court", home_city: "Tampa", home_state: "FL", home_zip: "33606", home_phone: "(813) 555-0123" };
  const response = await answersRoute(json(`/d/${firstToken}/answers`, { step: 4, answers: home }), { params: Promise.resolve({ token: firstToken }) });
  expect([response.status, await response.json()]).toEqual([200, { ok: true }]);
  const contact = ok(await admin.from("contacts").select("custom").eq("id", link.contactId).single(), "read the contact");
  expect(contact.custom).toMatchObject({ ...home, home_phone: "+18135550123" });
  const view = await portalView(scopedDb(admin, clientId), link, firstToken);
  expect(view.application.answers).toMatchObject({ ...home, home_phone: "+18135550123" });
  const refused = await answersRoute(json(`/d/${firstToken}/answers`, { step: 4, answers: { ...home, home_zip: "336" } }), { params: Promise.resolve({ token: firstToken }) });
  expect([refused.status, (await refused.json()).error]).toEqual([400, "invalid"]);
});

// Task F1-2e (EN665, EN667, EN673, C419): the boxes a new person ticked on step 1 wait in the held table; the emailed link's view shows them
// until a choice on record or the first step 2 takes them.
test("F1-2e: the emailed link's view shows the held boxes; texts unticked through preferences leaves marketing; step 2 leaves none", async () => {
  const response = await step1({ ...PERSON, first_name: "Hana", email: "hana.held@example.test", marketing: "on", texts: "on" }, { ip: "198.51.100.40" });
  expect(response.headers.get("location")).toBe(`/apply/${slug}?sent=1`);
  const email = fakeEmail();
  const hana = () => email.sent.filter((m) => m.to === "hana.held@example.test");
  for (let i = 0; i < 5 && hana().length === 0; i++) await tick({ providers: { email: email.sender } });
  const token = hana()[0]!.body.match(TOKEN_IN)![1]!;
  const link = (await resolveDocumentLink(admin, token))!;
  const held = async () => (await portalView(scopedDb(admin, clientId), link, token)).heldBoxes.map((b) => `${b.channel}:${b.purpose}`);
  expect(await held()).toEqual(["email:marketing", "voice:marketing", "sms:transactional"]);

  const prefs = await preferencesRoute(json(`/d/${token}/preferences`, { emailMarketing: true, texts: false }), { params: Promise.resolve({ token }) });
  expect([prefs.status, await prefs.json()]).toEqual([200, { ok: true }]);
  // the save is on record for both: texts revoked, and email marketing granted from the portal, so both leave the held list; a yes to other
  // funding options leaves the calls box held until step 2 confirms it (fix round 1, I1: only a no covers it)
  expect(await held()).toEqual(["voice:marketing"]);
  expect((await portalView(scopedDb(admin, clientId), link, token)).consents).toMatchObject({ emailMarketing: { status: "granted" }, texts: { status: "revoked" } });

  const answers = { legal_name: "Held Bakery LLC", entity_type: "LLC", industry: "Bakery", state: "FL", started: "2024-01", monthly_sales_cents: 1_000_000, credit_range: "650-699", ...MORE };
  const posted = await answersRoute(json(`/d/${token}/answers`, { step: 2, answers }), { params: Promise.resolve({ token }) });
  expect([posted.status, await posted.json()]).toEqual([200, { ok: true }]);
  expect(await held()).toEqual([]);
  const rows = superuserQuery(
    `select channel || ':' || purpose || ':' || status || ':' || source as row from public.consents where contact_id = ${link.contactId} and purpose = 'marketing' or (contact_id = ${link.contactId} and channel = 'sms') order by channel`,
  ) as { row: string }[];
  expect(rows.map((r) => r.row)).toEqual(["email:marketing:granted:portal", "sms:transactional:revoked:portal", "voice:marketing:granted:online application"]);
});

// Fix round 1 (I1): a stranger ticked "other funding options by email or phone" for Ivy's email; Ivy unticks it on her link. Her no covers
// both boxes it held, so step 2 confirms no marketing calls.
test("F1-2e I1: a no to other funding options takes both held marketing boxes; step 2 writes no marketing-calls grant", async () => {
  await step1({ ...PERSON, first_name: "Ivy", email: "ivy.held@example.test", marketing: "on", texts: "on" }, { ip: "198.51.100.41" });
  const email = fakeEmail();
  const ivy = () => email.sent.filter((m) => m.to === "ivy.held@example.test");
  for (let i = 0; i < 5 && ivy().length === 0; i++) await tick({ providers: { email: email.sender } });
  const token = ivy()[0]!.body.match(TOKEN_IN)![1]!;
  const link = (await resolveDocumentLink(admin, token))!;
  const held = async () => (await portalView(scopedDb(admin, clientId), link, token)).heldBoxes.map((b) => `${b.channel}:${b.purpose}`);
  expect(await held()).toEqual(["email:marketing", "voice:marketing", "sms:transactional"]);

  const prefs = await preferencesRoute(json(`/d/${token}/preferences`, { emailMarketing: false, texts: true }), { params: Promise.resolve({ token }) });
  expect([prefs.status, await prefs.json()]).toEqual([200, { ok: true }]);
  expect(await held()).toEqual([]); // texts granted from the portal, both marketing boxes revoked

  const answers = { legal_name: "Ivy Florist LLC", entity_type: "LLC", industry: "Florist", state: "FL", started: "2024-02", monthly_sales_cents: 900_000, credit_range: "700-749", ...MORE };
  const posted = await answersRoute(json(`/d/${token}/answers`, { step: 2, answers }), { params: Promise.resolve({ token }) });
  expect([posted.status, await posted.json()]).toEqual([200, { ok: true }]);
  const rows = superuserQuery(
    `select channel || ':' || purpose || ':' || status || ':' || source as row from public.consents where contact_id = ${link.contactId} and (purpose = 'marketing' or channel = 'sms') order by channel`,
  ) as { row: string }[];
  expect(rows.map((r) => r.row)).toEqual(["email:marketing:revoked:portal", "sms:transactional:granted:portal", "voice:marketing:revoked:portal"]);
});

// EN677: the file view's facts carry one link through each phase today's records reach, read as the portal's route reads them (clientPhase).
test("F1-2e: one link through each phase: applied, signed, documents in, with a lender, closing, funded", async () => {
  const link = (await resolveDocumentLink(admin, firstToken))!;
  const deal = link.opportunityId!;
  const read = async () => (await portalView(scopedDb(admin, clientId), link, firstToken)).file!;
  const phase = async () => {
    const f = await read();
    const records = {
      lost: f.stage.kind === "lost",
      markedFunded: f.status === "won",
      accepted: f.accepted,
      offerPublished: false,
      submissionSent: f.sent > 0,
      itemsAccepted: f.itemsAcceptedAt !== null,
      applicationSigned: f.signedAt !== null,
    };
    return clientPhase(records, fileStagePhase(f.pipeline, f.stage.key, f.stage.kind, f.stageOrder)).status;
  };
  expect(await read()).toMatchObject({ pipeline: "business_funding", stage: { key: "new_application", kind: "open" }, status: "open", sent: 0, signedAt: null });
  expect(await phase()).toBe("stage");

  // one statement per call (superuserExec)
  superuserExec(`insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
                 values (${clientId}, ${link.contactId}, ${deal}, 'contract', 'contract-1.pdf', 'application/pdf', 1000, 'stored', 'signing', '${clientId}/${randomUUID()}')`);
  superuserExec(`with r as (
      insert into public.signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count, status, purpose)
      select ${clientId}, ${link.contactId}, ${deal}, 'Business funding application', 'text', max(id), sha256('a'::bytea), 2, 'sent', 'funding_application'
      from public.vault_documents where opportunity_id = ${deal} returning *)
    insert into public.signing_signers (client_id, request_id, position, contact_id, name, email, status, signed_name, method, signed_at)
      select client_id, id, 1, contact_id, 'Nina Novak', 'nina.novak@example.test', 'signed', 'Nina Novak', 'typed', now() from r`);
  superuserExec(`update public.signing_requests set status = 'signed', signed_at = now(), signed_document_id = original_document_id, signed_sha256 = sha256('s'::bytea)
                 where opportunity_id = ${deal}`);
  expect((await read()).signedAt).not.toBeNull();
  expect(await phase()).toBe("apply_done");

  superuserExec(`update public.document_requests set status = case when kind = 'authorization' then 'done' else 'accepted' end
                 where link_id = ${link.linkId} and kind in ('document', 'authorization')`);
  expect((await read()).itemsAcceptedAt).not.toBeNull();
  expect(await phase()).toBe("documents_done");

  superuserExec(`insert into public.lenders (client_id, name, class, status) values (${clientId}, 'Harbor Capital ${stamp}', 'term', 'active')`);
  superuserExec(`insert into public.submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
                 select ${clientId}, ${deal}, id, 'Term loan', 'submitted', now(), '{}' from public.lenders where client_id = ${clientId}`);
  expect(await read()).toMatchObject({ sent: 1, accepted: false, acceptedLender: null });
  expect(await phase()).toBe("lenders");

  superuserExec(`update public.submissions set status = 'accepted' where opportunity_id = ${deal}`);
  expect((await read()).acceptedLender).toBeNull(); // Nina has not authorized sharing with term lenders
  superuserExec(`insert into public.authorization_texts (client_id, kind, title, body, body_sha256)
                 values (${clientId}, 'data_sharing', 'Sharing', 'Sharing ${stamp}', sha256(convert_to('Sharing ${stamp}', 'UTF8')))`);
  superuserExec(`insert into public.authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope)
                 select ${clientId}, ${link.contactId}, 'data_sharing', id, body_sha256, 'granted', '{"lender_classes": ["Term loan lenders"]}'
                 from public.authorization_texts where client_id = ${clientId} and kind = 'data_sharing'`);
  expect(await read()).toMatchObject({ accepted: true, acceptedLender: `Harbor Capital ${stamp}` });
  expect(await phase()).toBe("closing");

  // as Mark funded does it (funding_won_guard lets only that path close a funding deal as won)
  superuserExec(`do $$ begin
    perform set_config('trifecta.marking_funded', 'on', true);
    update public.opportunities set status = 'won', closed_at = now(), custom = custom || '{"funded_on": "2026-11-20"}' where id = ${deal};
  end $$`);
  expect(await read()).toMatchObject({ status: "won", fundedOn: "2026-11-20" });
  expect(await phase()).toBe("funded");
});
