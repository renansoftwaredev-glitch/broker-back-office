// Broker P1 Task 2 (spec 6.1): the "Become a partner" routes against the local Supabase. The form's post (one reply for every case), the
// emailed link (through the Resend mock), the button's post that makes the request wait and emails the owners and admins, the honeypot,
// the limits per email and per address, and the app's Origin on every post.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { type MockResendAccount, type ResendMock, startResendMock } from "./mocks/resend";

const later = vi.hoisted(() => ({ pending: [] as Promise<unknown>[] }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (run: () => unknown) => {
    later.pending.push(Promise.resolve().then(run));
  },
}));

import { POST as confirmRoute } from "@/app/(public)/partners/[code]/join/[token]/confirm/route";
import * as confirmModule from "@/app/(public)/partners/[code]/join/[token]/confirm/route";
import { POST as sendRoute } from "@/app/(public)/partners/[code]/join/send/route";
import { signupOpen } from "@/lib/partners/signup-server";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const DOMAIN = `agents-${stamp}.example.test`;
const ORIGIN = new URL(process.env.APP_URL!).origin;
let fx: Fixture;
let owner: Member;
let ownerEmail = "";
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let code = "";
let ip = 0;

function post(path: string, fields: Record<string, string>, { origin = ORIGIN as string | null, from = "" } = {}) {
  const body = new URLSearchParams(fields).toString();
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    "content-length": String(Buffer.byteLength(body)),
    "x-forwarded-for": from || `198.51.100.${(ip += 1)}`,
  };
  if (origin) headers.origin = origin;
  return new Request(`${ORIGIN}${path}`, { method: "POST", body, headers });
}
const join = (fields: Record<string, string>, options?: Parameters<typeof post>[2]) =>
  sendRoute(post(`/partners/${code}/join/send`, { name: "Ann Agent", company: "Agent Co", phone: "2125550100", website: "", ...fields }, options), {
    params: Promise.resolve({ code }),
  });
const confirm = (token: string, options?: Parameters<typeof post>[2]) =>
  confirmRoute(post(`/partners/${code}/join/${token}/confirm`, {}, options), { params: Promise.resolve({ code, token }) });
const settled = async () => void (await Promise.all(later.pending.splice(0)));
const emailsTo = (to: string) => account.emails.filter((e) => e.to.includes(to));
const linkIn = (text: string) => new RegExp(`/partners/${code}/join/([A-Za-z0-9_-]{43})`).exec(text)?.[1] ?? null;
const requests = async (email: string) =>
  ok(await admin.from("partner_applications").select("status").eq("client_id", clientId).eq("email", email), "read the requests");

beforeAll(async () => {
  resend = await startResendMock();
  process.env.RESEND_BASE_URL = resend.url;
  account = resend.addAccount();
  account.domains.push({ id: randomUUID(), name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Agent Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  await fx.ownAccount(clientId);
  const secret = `conn_resend_${clientId}`;
  ok(await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: secret, p_secret: account.key }), "store the key");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "resend", status: "connected", account_ref: `office@${DOMAIN}`, vault_secret_name: secret }).select("id"), "connect Resend");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "send through Resend");
  owner = await fx.owner();
  ownerEmail = (await admin.auth.admin.getUserById(owner.id)).data.user!.email!;
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "Acme Funding", p_kind: "funding" }), "start the program");
  code = ok(await admin.from("partner_programs").select("code").eq("client_id", clientId).single(), "read the code").code;
});

afterAll(async () => {
  await fx?.cleanup();
  await resend?.close();
});

test("with signup off the page is closed and a post stores nothing", async () => {
  expect(await signupOpen(code)).toBe(false);
  const res = await join({ email: `off-${stamp}@example.test` });
  expect(res.headers.get("location")).toBe(`/partners/${code}/join?sent=1`);
  await settled();
  expect(await requests(`off-${stamp}@example.test`)).toHaveLength(0);
  expect(emailsTo(`off-${stamp}@example.test`)).toHaveLength(0);
});

test("signup round trip: form, emailed link, button, the request waits and the broker is emailed", async () => {
  ok(await admin.from("partner_programs").update({ self_signup: true }).eq("client_id", clientId).select("id"), "turn signup on");
  expect(await signupOpen(code)).toBe(true);
  const email = `ann-${stamp}@example.test`;
  const res = await join({ email: email.toUpperCase() });
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`/partners/${code}/join?sent=1`);
  await settled();
  const [mail] = emailsTo(email);
  expect(mail?.subject).toBe("Confirm your partner request for Acme Funding");
  const token = linkIn(mail!.text)!;
  expect(token).not.toBeNull();
  // a link scanner's GET reaches no handler that could use it
  expect(Object.keys(confirmModule)).toEqual(["POST"]);
  expect(await requests(email)).toEqual([{ status: "unconfirmed" }]);

  const done = await confirm(token);
  expect(done.headers.get("location")).toBe(`/partners/${code}/join?confirmed=1`);
  await settled();
  expect(await requests(email)).toEqual([{ status: "waiting" }]);
  expect(emailsTo(ownerEmail).map((m) => m.subject)).toContain("New partner request: Ann Agent, Agent Co");
  expect((await confirm(token)).headers.get("location")).toBe(`/partners/${code}/join?error=expired`);
});

test("a filled honeypot gets the same reply and stores nothing", async () => {
  const email = `bot-${stamp}@example.test`;
  const res = await join({ email, website: "http://spam.example" });
  expect(res.headers.get("location")).toBe(`/partners/${code}/join?sent=1`);
  await settled();
  expect(await requests(email)).toHaveLength(0);
  expect(emailsTo(email)).toHaveLength(0);
});

test("the limits: a fourth request for one email, a sixth from one address, both answered the same with no email", async () => {
  const email = `flood-${stamp}@example.test`;
  for (let i = 0; i < 4; i++) expect((await join({ email })).headers.get("location")).toBe(`/partners/${code}/join?sent=1`);
  await settled();
  expect(emailsTo(email)).toHaveLength(3);
  const from = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
  for (let i = 0; i < 6; i++) expect((await join({ email: `net${i}-${stamp}@example.test` }, { from })).headers.get("location")).toBe(`/partners/${code}/join?sent=1`);
  await settled();
  expect(emailsTo(`net5-${stamp}@example.test`)).toHaveLength(0);
  expect(emailsTo(`net4-${stamp}@example.test`)).toHaveLength(1);
});

test("a bad field goes back with a fixed message; a post from another site is refused", async () => {
  expect((await join({ email: "not-an-email" })).headers.get("location")).toBe(`/partners/${code}/join?error=fields`);
  expect((await join({ email: `x-${stamp}@example.test` }, { origin: "https://evil.example" })).status).toBe(403);
  expect((await confirm("x".repeat(43), { origin: "https://evil.example" })).status).toBe(403);
});
