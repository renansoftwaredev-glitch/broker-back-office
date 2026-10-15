// The partner portal's sign-in routes end to end against the local Supabase (Task 94a; spec ledger design/partner-portal-spec.md §4): the
// email form's post, the emailed link (through the Resend mock), the button's post that starts the session, sign-out, and the staff
// "Add a partner" action's invite. Every POST needs the app's own Origin; sign-out needs the session's CSRF token too.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { type MockResendAccount, type ResendMock, startResendMock } from "./mocks/resend";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
// after(): the email goes once the answer is sent; here the test waits for it
const later = vi.hoisted(() => ({ pending: [] as Promise<unknown>[] }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (run: () => unknown) => {
    later.pending.push(Promise.resolve().then(run));
  },
}));

import { POST as confirmRoute } from "@/app/(public)/partners/[code]/sign-in/[token]/confirm/route";
import * as confirmModule from "@/app/(public)/partners/[code]/sign-in/[token]/confirm/route";
import { POST as sendRoute } from "@/app/(public)/partners/[code]/sign-in/send/route";
import { POST as signOutRoute } from "@/app/(public)/partners/[code]/sign-out/route";
import { addPartner } from "@/lib/actions/partners";
import { csrfFor } from "@/lib/partners/auth";
import { tokenHash } from "@/lib/proposals/token";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const DOMAIN = `partners-${stamp}.example.test`;
const ORIGIN = new URL(process.env.APP_URL!).origin;
const realEmail = `dana-${stamp}@example.test`;
let fx: Fixture;
let owner: Member;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let code = "";
let ip = 0;

// A form post as a browser sends it: the body's length declared, the app's Origin (or `origin`), a fresh forwarded address per call so the
// per-address limit never trips across tests, and any cookie.
function post(path: string, fields: Record<string, string>, { origin = ORIGIN as string | null, cookie = "" } = {}) {
  const body = new URLSearchParams(fields).toString();
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    "content-length": String(Buffer.byteLength(body)),
    "x-forwarded-for": `198.51.100.${(ip += 1)}`,
  };
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  return new Request(`${ORIGIN}${path}`, { method: "POST", body, headers });
}
const ask = (email: string, options?: Parameters<typeof post>[2]) =>
  sendRoute(post(`/partners/${code}/sign-in/send`, { email }, options), { params: Promise.resolve({ code }) });
const confirm = (token: string, options?: Parameters<typeof post>[2]) =>
  confirmRoute(post(`/partners/${code}/sign-in/${token}/confirm`, {}, options), { params: Promise.resolve({ code, token }) });
const signOut = (fields: Record<string, string>, cookie: string, origin?: string | null) =>
  signOutRoute(post(`/partners/${code}/sign-out`, fields, { cookie, origin: origin === undefined ? ORIGIN : origin }), { params: Promise.resolve({ code }) });

async function settled() {
  await Promise.all(later.pending.splice(0));
}
const emailsTo = (to: string) => account.emails.filter((e) => e.to.includes(to));
const linkIn = (text: string) => new RegExp(`/partners/${code}/sign-in/([A-Za-z0-9_-]{43})`).exec(text)?.[1] ?? null;
const sessionOf = async (cookie: string) =>
  (await admin.rpc("partner_session_read", { p_code: code, p_session_hash: tokenHash(cookie) })).data as { person: string; partner: string } | null;

beforeAll(async () => {
  resend = await startResendMock();
  process.env.RESEND_BASE_URL = resend.url;
  account = resend.addAccount();
  account.domains.push({ id: randomUUID(), name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Partner Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  await fx.ownAccount(clientId);
  const secret = `conn_resend_${clientId}`;
  ok(await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: secret, p_secret: account.key }), "store the key");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "resend", status: "connected", account_ref: `office@${DOMAIN}`, vault_secret_name: secret }).select("id"), "connect Resend");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "send through Resend");
  owner = await fx.owner();
  session.client = owner.client;
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "Trifecta Funding", p_kind: "funding" }), "start the program");
  code = ok(await admin.from("partner_programs").select("code").eq("client_id", clientId).single(), "read the code").code;
});

afterAll(async () => {
  await fx?.cleanup();
  await resend?.close();
});

test("an owner adds a partner; the person gets an invite with a sign-in link", async () => {
  const added = await addPartner({ client_id: clientId, name: "Lakeshore Capital", kind: "iso", person: "Dana Whitfield", email: realEmail.toUpperCase(), earns_commission: false });
  expect(added).toMatchObject({ ok: true, data: { email: "sent" } });
  const [invite] = emailsTo(realEmail);
  expect(invite?.subject).toBe("Trifecta Funding added you as a partner");
  expect(invite?.text).toContain("The link works once, for 15 minutes.");
  expect(linkIn(invite!.text)).not.toBeNull();
  const audit = ok(await admin.from("audit_log").select("action").eq("client_id", clientId).like("action", "partner.%").order("id"), "read the audit");
  expect(audit.map((a) => a.action)).toEqual(["partner.program_saved", "partner.added", "partner.link_sent"]);
});

test("sign-in round trip: email, link, button, session, sign-out", async () => {
  const before = emailsTo(realEmail).length;
  const asked = await ask(` ${realEmail} `);
  expect(asked.status).toBe(303);
  expect(asked.headers.get("location")).toBe(`/partners/${code}/sign-in?sent=1`);
  await settled();
  const mails = emailsTo(realEmail);
  expect(mails).toHaveLength(before + 1);
  expect(mails.at(-1)!.subject).toBe("Your sign-in link for Trifecta Funding");
  const token = linkIn(mails.at(-1)!.text)!;
  expect(token).not.toBeNull();

  // a link scanner's GET reaches no handler that could use it: the confirm route takes POST only, and the link is still unused
  expect(Object.keys(confirmModule)).toEqual(["POST"]);
  const link = ok(await admin.from("partner_login_links").select("used_at").eq("token_hash", tokenHash(token)).single(), "read the link");
  expect(link.used_at).toBeNull();

  const signedIn = await confirm(token);
  expect(signedIn.status).toBe(303);
  expect(signedIn.headers.get("location")).toBe(`/partners/${code}`);
  const cookie = /^partner_session=([A-Za-z0-9_-]{43}); Path=\/partners\/[a-z0-9]+; Max-Age=604800; HttpOnly; SameSite=Lax/.exec(signedIn.headers.get("set-cookie") ?? "");
  expect(cookie).not.toBeNull();
  const value = cookie![1]!;
  // Task 92-7 fix round 1 (m1): a new sign-in clears the last person's search words
  expect(signedIn.headers.getSetCookie()).toContainEqual(expect.stringMatching(/^partner_search=; Path=\/partners\/[a-z0-9]+; Max-Age=0; HttpOnly; SameSite=Lax/));
  expect(await sessionOf(value)).toMatchObject({ person: "Dana Whitfield", partner: "Lakeshore Capital" });

  // the link works once
  const again = await confirm(token);
  expect(again.headers.get("location")).toBe(`/partners/${code}/sign-in?error=expired`);

  // sign-out needs the session's CSRF token, and the app's Origin
  expect((await signOut({}, `partner_session=${value}`)).status).toBe(403);
  expect((await signOut({ csrf: csrfFor("x".repeat(43)) }, `partner_session=${value}`)).status).toBe(403);
  expect((await signOut({ csrf: csrfFor(value) }, `partner_session=${value}`, "https://evil.example")).status).toBe(403);
  expect(await sessionOf(value)).not.toBeNull();
  const out = await signOut({ csrf: csrfFor(value) }, `partner_session=${value}`);
  expect(out.status).toBe(303);
  expect(out.headers.get("location")).toBe(`/partners/${code}/sign-in?out=1`);
  expect(out.headers.get("set-cookie")).toContain("partner_session=; Path=/partners/");
  expect(out.headers.getSetCookie()).toContainEqual(expect.stringMatching(/^partner_search=; Path=\/partners\/[a-z0-9]+; Max-Age=0/)); // m1
  expect(await sessionOf(value)).toBeNull();
});

test("an unknown email gets the same answer and no email", async () => {
  const sent = account.emails.length;
  const known = await ask(realEmail);
  const unknown = await ask(`nobody-${stamp}@example.test`);
  await settled();
  expect([unknown.status, unknown.headers.get("location")]).toEqual([known.status, known.headers.get("location")]);
  expect(account.emails.length).toBe(sent + 1); // the real one's only
});

test("a POST without the app's Origin is refused, and uses nothing", async () => {
  expect((await ask(realEmail, { origin: null })).status).toBe(403);
  expect((await ask(realEmail, { origin: "https://evil.example" })).status).toBe(403);
  await settled();
  const token = linkIn(emailsTo(realEmail).at(-1)!.text)!;
  expect((await confirm(token, { origin: "https://evil.example" })).status).toBe(403);
  expect((await confirm(token, { origin: null })).status).toBe(403);
  const link = ok(await admin.from("partner_login_links").select("used_at").eq("token_hash", tokenHash(token)).single(), "read the link");
  expect(link.used_at).toBeNull();
  expect((await confirm(token)).headers.get("location")).toBe(`/partners/${code}`); // still good for the real button
});

test("a malformed address or email gets plain answers", async () => {
  expect((await ask("not-an-email")).headers.get("location")).toBe(`/partners/${code}/sign-in?error=email`);
  expect((await confirm("short")).headers.get("location")).toBe(`/partners/${code}/sign-in?error=expired`);
});

// EN222 (Task 94e fix round 1, I6): "Send a sign-in link to all active partners". One link per active partner, with the same limits as one
// link (a person with 3 live links gets none; a paused partner gets none); owners and admins only; the answer is counts, never who.
test("send a sign-in link to all active partners", async () => {
  const bEmail = `bulk-b-${stamp}@example.test`;
  const cEmail = `bulk-c-${stamp}@example.test`;
  const dEmail = `bulk-d-${stamp}@example.test`;
  for (const [name, email] of [["Bulk B", bEmail], ["Bulk C", cEmail], ["Bulk D", dEmail]] as const) {
    expect(await addPartner({ client_id: clientId, name, kind: "iso", person: name, email, earns_commission: false })).toMatchObject({ ok: true });
  }
  const users = ok(await admin.from("partner_users").select("id, partner_id, email").eq("client_id", clientId), "read the people");
  const by = (email: string) => users.find((u) => u.email === email)!;
  expect((await owner.client.rpc("partner_set_status", { p_client_id: clientId, p_partner_id: by(cEmail).partner_id, p_status: "paused" })).error).toBeNull();
  // start clean: only D keeps live links (its invite plus two more: 3 that still work)
  ok(await admin.from("partner_login_links").delete().eq("client_id", clientId).neq("partner_user_id", by(dEmail).id).select("id"), "clear links");
  for (const n of [1, 2]) {
    ok(await admin.from("partner_login_links").insert({ client_id: clientId, partner_user_id: by(dEmail).id, token_hash: tokenHash(`bulk-${stamp}-${n}`), expires_at: new Date(Date.now() + 600_000).toISOString() }).select("id"), "add a live link");
  }
  const { sendAllPartnerSignInLinks } = await import("@/lib/actions/partners");

  // staff may not
  const staff = await fx.member("staff", [clientId]);
  session.client = staff.client;
  const refused = await sendAllPartnerSignInLinks({ client_id: clientId });
  session.client = owner.client;
  expect(refused.ok).toBe(false);

  // Task 92-7 (C60): an active partner with no one to sign in is counted, not skipped silently
  const lonely = ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: `Nobody ${stamp}`, p_kind: "other", p_person_name: "Gone Person", p_email: `gone-${stamp}@example.test` }), "add") as { partner_id: number };
  ok(await admin.from("partner_users").delete().eq("partner_id", lonely.partner_id).select("id"), "remove its person");
  const before = { dana: emailsTo(realEmail).length, b: emailsTo(bEmail).length, c: emailsTo(cEmail).length, d: emailsTo(dEmail).length };
  const sent = await sendAllPartnerSignInLinks({ client_id: clientId });
  expect(sent).toEqual({ ok: true, data: { sent: 2, limited: 1, failed: 0, noSender: false, noPerson: 1 } }); // Dana and B; D has 3; C is paused; Nobody has no one
  expect(JSON.stringify(sent)).not.toMatch(/@|Bulk|Lakeshore|Dana/);
  expect(emailsTo(realEmail)).toHaveLength(before.dana + 1);
  expect(emailsTo(bEmail)).toHaveLength(before.b + 1);
  expect(emailsTo(cEmail)).toHaveLength(before.c);
  expect(emailsTo(dEmail)).toHaveLength(before.d);
  const live = ok(await admin.from("partner_login_links").select("partner_user_id").eq("client_id", clientId).is("used_at", null).gt("expires_at", new Date().toISOString()), "read the links");
  const count = (id: number) => live.filter((l) => l.partner_user_id === id).length;
  expect([count(by(realEmail).id), count(by(bEmail).id), count(by(cEmail).id), count(by(dEmail).id)]).toEqual([1, 1, 0, 3]);
  const audit = ok(await admin.from("audit_log").select("action").eq("client_id", clientId).eq("action", "partner.link_sent"), "read the audit");
  expect(audit.length).toBeGreaterThanOrEqual(2);
});
