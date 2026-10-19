// Partner referrals end to end against the local Supabase (Task 94b; spec ledger design/partner-portal-spec.md §9): the partner's form
// (the server action: the app's Origin and the session's CSRF token), the partner's "Referral received" email and the owner's confirmation
// email (through the Resend mock), the owner's button that records their own email and voice consent, the referral link, and the list a
// partner reads. Acceptance (1), (2), (4) and (8) on the app side; the database's own checks are in partner_referrals.test.sql.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { type MockResendAccount, type ResendMock, startResendMock } from "./mocks/resend";

// the server action's request: its headers and cookies, set per test
const request = vi.hoisted(() => ({ headers: new Headers(), cookie: "" }));
vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: (name: string) => (name === "partner_session" && request.cookie ? { name, value: request.cookie } : undefined) }),
}));
// after(): the emails go once the answer is sent; here the test waits for them
const later = vi.hoisted(() => ({ pending: [] as Promise<unknown>[] }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (run: () => unknown) => {
    later.pending.push(Promise.resolve().then(run));
  },
}));
// redirect() ends the action: the test reads where it went
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

import { POST as yesRoute } from "@/app/(public)/partners/[code]/confirm/[token]/yes/route";
import { csrfFor } from "@/lib/partners/auth";
import { referFromLink, referFromPartner } from "@/lib/partners/referral-actions";
import { partnerReferrals } from "@/lib/partners/referrals";
import { newLinkToken } from "@/lib/proposals/token";

const admin = localAdmin();
// digits only (C129): a hex stamp can spell "fee", and the business name that carries it must hold no fee, rate or amount word
const stamp = String(randomInt(10_000_000, 100_000_000));
const DOMAIN = `referrals-${stamp}.example.test`;
const ORIGIN = new URL(process.env.APP_URL!).origin;
let fx: Fixture;
let owner: Member;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let code = "";
let refCode = "";
const dana = newLinkToken(); // Dana's session (partner Lakeshore)
const priya = newLinkToken(); // Priya's session (partner Meridian)
const danaEmail = `dana-${stamp}@example.test`;
let ip = 0;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const referral = (email: string, over: Record<string, string> = {}) =>
  form({
    first_name: "Maria",
    last_name: "Gonzalez",
    business_name: `Gonzalez Landscaping ${stamp}`,
    email,
    phone: `(312) 555-01${String(ip % 100).padStart(2, "0")}`,
    purpose: "Equipment",
    notes: "",
    owner_tick: "on",
    consent_tick: "on",
    ...over,
  });
function as(cookie: string, { origin = ORIGIN as string | null } = {}) {
  request.cookie = cookie;
  request.headers = new Headers({ "x-forwarded-for": `198.51.100.${(ip += 1) % 250}`, "user-agent": "Integration browser" });
  if (origin) request.headers.set("origin", origin);
}
// runs an action; its redirect, else its state
async function run<T>(action: () => Promise<T>): Promise<{ to: string } | T> {
  try {
    return await action();
  } catch (caught) {
    if ((caught as { to?: string }).to) return { to: (caught as { to: string }).to };
    throw caught;
  }
}
async function settled() {
  await Promise.all(later.pending.splice(0));
}
const emailsTo = (to: string) => account.emails.filter((e) => e.to.includes(to));
const confirmToken = (text: string) => new RegExp(`/partners/${code}/confirm/([A-Za-z0-9_-]{43})`).exec(text)?.[1] ?? null;
const yes = (token: string, origin: string | null = ORIGIN) => {
  const headers: Record<string, string> = { "x-forwarded-for": "203.0.113.77", "user-agent": "Owner browser", "content-length": "0" };
  if (origin) headers.origin = origin;
  return yesRoute(new Request(`${ORIGIN}/partners/${code}/confirm/${token}/yes`, { method: "POST", headers }), { params: Promise.resolve({ code, token }) });
};

beforeAll(async () => {
  resend = await startResendMock();
  process.env.RESEND_BASE_URL = resend.url;
  account = resend.addAccount();
  account.domains.push({ id: randomUUID(), name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Referral Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  await fx.ownAccount(clientId);
  const secret = `conn_resend_${clientId}`;
  ok(await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: secret, p_secret: account.key }), "store the key");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "resend", status: "connected", account_ref: `office@${DOMAIN}`, vault_secret_name: secret }).select("id"), "connect Resend");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "send through Resend");
  // the program's pipeline, as the funding pack makes it (shortened)
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make the pipeline").id;
  ok(await admin.from("pipeline_stages").insert([
    { client_id: clientId, pipeline_id: pipeline, key: "new_application", name: "New Application", position: 0, kind: "open" },
    { client_id: clientId, pipeline_id: pipeline, key: "in_review", name: "In Review", position: 1, kind: "open" },
  ]).select("id"), "make the stages");
  owner = await fx.owner();
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "Trifecta Funding", p_kind: "funding" }), "start the program");
  code = ok(await admin.from("partner_programs").select("code").eq("client_id", clientId).single(), "read the code").code;
  for (const [name, person, email, session] of [["Lakeshore", "Dana Whitfield", danaEmail, dana], ["Meridian", "Priya Raman", `priya-${stamp}@example.test`, priya]] as const) {
    const made = ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: name, p_kind: "iso", p_person_name: person, p_email: email }), "add a partner") as { user_id: number };
    ok(await admin.from("partner_sessions").insert({ id_hash: session.hash, client_id: clientId, partner_user_id: made.user_id, expires_at: new Date(Date.now() + 86_400_000).toISOString() }).select("client_id"), "sign them in");
  }
  refCode = ok(await admin.from("partners").select("ref_code").eq("client_id", clientId).eq("name", "Lakeshore").single(), "read the link code").ref_code;
});

afterAll(async () => {
  await fx?.cleanup();
  await resend?.close();
});

test("a partner's referral is refused without the app's Origin or the session's CSRF token, and nothing is stored", async () => {
  const before = (await admin.from("referrals").select("id", { count: "exact", head: true }).eq("client_id", clientId)).count;
  as(dana.token, { origin: "https://evil.example" });
  expect(await run(() => referFromPartner(code, {}, referral(`x-${stamp}@example.test`, { csrf: csrfFor(dana.token) })))).toEqual({ error: "This page could not send the referral. Reload it and try again." });
  as(dana.token);
  expect(await run(() => referFromPartner(code, {}, referral(`x-${stamp}@example.test`, { csrf: csrfFor(priya.token) })))).toMatchObject({ error: expect.any(String) });
  as(dana.token);
  expect(await run(() => referFromPartner(code, {}, referral(`x-${stamp}@example.test`)))).toMatchObject({ error: expect.any(String) });
  expect((await admin.from("referrals").select("id", { count: "exact", head: true }).eq("client_id", clientId)).count).toBe(before);
});

test("a missing business name or tick is refused with the entries kept (acceptance 1)", async () => {
  as(dana.token);
  const state = await run(() => referFromPartner(code, {}, referral(`kept-${stamp}@example.test`, { csrf: csrfFor(dana.token), business_name: "", consent_tick: "" })));
  expect(state).toMatchObject({
    fields: { business_name: "Enter the business name", consent_tick: "Tick this box to say they agreed to hear from us" },
    values: { email: `kept-${stamp}@example.test`, first_name: "Maria", consent_tick: "" },
  });
  expect((await admin.from("contacts").select("id").eq("email", `kept-${stamp}@example.test`)).data).toEqual([]);
});

test("the form: stored, the partner is told, the owner confirms by the emailed button, and only then consents (email and voice, never sms)", async () => {
  const ownerEmail = `maria-${stamp}@example.test`;
  as(dana.token);
  const done = await run(() => referFromPartner(code, {}, referral(ownerEmail, { csrf: csrfFor(dana.token), notes: "Call after 3 PM" })));
  expect(done).toEqual({ to: `/partners/${code}/referrals?sent=1` });
  await settled();

  const received = emailsTo(danaEmail).at(-1)!;
  expect(received.subject).toBe(`We received your referral for Gonzalez Landscaping ${stamp}`);
  expect(received.text).toContain(`/partners/${code}/referrals`);
  expect(received.text).not.toMatch(/new|existing|already/i); // never whether the owner was known
  const asked = emailsTo(ownerEmail).at(-1)!;
  expect(asked.subject).toBe("Please confirm: Lakeshore referred you to Trifecta Funding");
  expect(asked.text).toContain("by email and phone");
  // C160: the words without the link, whose code and token are random letters ("...sMs...", "...ai-...")
  expect(asked.text.replace(/https?:\/\/\S+/g, "")).not.toMatch(/\btext|sms|rate|approv|AI\b/i);
  const token = confirmToken(asked.text)!;
  expect(token).not.toBeNull();

  const contact = ok(await admin.from("contacts").select("id").eq("client_id", clientId).eq("email", ownerEmail).single(), "read the contact");
  const consents = async () => ok(await admin.from("consents").select("channel, purpose, status").eq("contact_id", contact.id).order("channel"), "read the consents");
  expect(await consents()).toEqual([]);

  expect((await yes(token, "https://evil.example")).status).toBe(403);
  expect((await yes(token, null)).status).toBe(403);
  expect(await consents()).toEqual([]);
  expect(ok(await admin.from("referrals").select("confirm_sent_at").eq("contact_id", contact.id).single(), "read the referral").confirm_sent_at).not.toBeNull();
  const pressed = await yes(token);
  expect([pressed.status, pressed.headers.get("location")]).toEqual([303, `/partners/${code}/confirm/${token}?done=1`]);
  expect(await consents()).toEqual([
    { channel: "email", purpose: "marketing", status: "granted" },
    { channel: "voice", purpose: "marketing", status: "granted" },
  ]);
  expect((await yes(token)).headers.get("location")).toBe(`/partners/${code}/confirm/${token}`); // once
});

test("the link: double opt-in (EN210): the owner is emailed a button, and consent is recorded only when they press it; a filled hidden field stores nothing", async () => {
  const ownerEmail = `tom-${stamp}@example.test`;
  as("");
  const done = await run(() => referFromLink(code, refCode, {}, referral(ownerEmail, { first_name: "Tom", last_name: "Brown", business_name: `Brightline ${stamp}` })));
  expect(done).toEqual({ to: `/partners/${code}/r/${refCode}?sent=1` });
  await settled();
  const asked = emailsTo(ownerEmail).at(-1)!;
  expect(asked.subject).toBe("Please confirm you want to hear from Trifecta Funding");
  expect(asked.text).toContain(`You asked Trifecta Funding about funding for Brightline ${stamp}, through a link from Lakeshore.`);
  const contact = ok(await admin.from("contacts").select("id").eq("client_id", clientId).eq("email", ownerEmail).single(), "read the contact");
  const channels = async () => ok(await admin.from("consents").select("channel").eq("contact_id", contact.id).order("channel"), "read the consents").map((c) => c.channel);
  expect(await channels()).toEqual([]);
  const pressed = await yes(confirmToken(asked.text)!);
  expect(pressed.headers.get("location")).toContain("?done=1");
  expect(await channels()).toEqual(["email", "voice"]);

  as("");
  const bot = await run(() => referFromLink(code, refCode, {}, referral(`bot-${stamp}@example.test`, { website: "http://spam.example" })));
  expect(bot).toEqual({ to: `/partners/${code}/r/${refCode}?sent=1` });
  expect((await admin.from("contacts").select("id").eq("email", `bot-${stamp}@example.test`)).data).toEqual([]);

  as("");
  expect(await run(() => referFromLink(code, "notarealcode00", {}, referral(`n-${stamp}@example.test`)))).toMatchObject({
    error: "This referral link is not active. Ask the person who sent it to you for a new one.",
  });
});

test("a partner reads only their own referrals, in words, with no stage, amount, fee or rate (acceptance 4, 9)", async () => {
  as(priya.token);
  const theirs = await run(() => referFromPartner(code, {}, referral(`priya-ref-${stamp}@example.test`, { csrf: csrfFor(priya.token), business_name: `Meridian Pick ${stamp}` })));
  expect(theirs).toMatchObject({ to: expect.stringContaining("/referrals?sent=1") });
  await admin.from("opportunities").update({ value_cents: 4242424200 }).eq("client_id", clientId);
  const mine = (await partnerReferrals(code, dana.token))!;
  expect(mine.rows.map((r) => r.business).sort()).toEqual([`Brightline ${stamp}`, `Gonzalez Landscaping ${stamp}`]);
  expect(mine.rows.every((r) => r.word === "Received")).toBe(true);
  expect(mine.refCode).toBe(refCode);
  expect(JSON.stringify(mine)).not.toMatch(/42424|value|fee|rate|amount|stage|New Application/i);
  expect((await partnerReferrals(code, priya.token))!.rows.map((r) => r.business)).toEqual([`Meridian Pick ${stamp}`]);
  expect(await partnerReferrals(code, newLinkToken().token)).toBeNull();
});
