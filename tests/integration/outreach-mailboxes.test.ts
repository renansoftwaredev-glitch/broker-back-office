// Task R6c-2 (lead engine spec rev 8 "Sending setup", the tenancy decision; EN426; EN428 C9, C32): Settings → Sending's actions and the outreach
// mailboxes against the local Supabase, a stand-in for DNS (mocks/dns.ts) and the Google mock with Gmail (mocks/gmail.ts), as the outreach
// workspace's own Internal app (OUTREACH_GOOGLE_CLIENT_ID and _SECRET; never the main Google app's). "Add a domain" checks the records live
// (green and red); "Connect a mailbox" refuses a sender's name with a word prospecting email never uses before anything is made, asks for
// gmail.send and gmail.readonly, and the callback (GET /api/oauth/google/callback, a state with provider "outreach") keeps the mailbox's own
// token in Vault and reads it once; sendFromMailbox uses the lead's mailbox's own token and sets both unsubscribe headers, and refuses a
// mailbox it cannot read, a paused one and another client's. Nothing reaches Google or a real DNS server.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { GET } from "@/app/api/oauth/google/callback/route";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { addMailbox, addSenderDomain, checkSenderDomain, connectMailbox, removeMailbox, removeSenderDomain } from "@/lib/actions/sending";
import { ProviderError } from "@/lib/automation/errors";
import { NAME_PAUSED, OUTREACH_SCOPES, type OutgoingEmail, sendFromMailbox } from "@/lib/outreach/mailboxes";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { type DnsMock, startDnsMock, workspaceDomain } from "./mocks/dns";
import { type GmailMock, startGmailMock } from "./mocks/gmail";

const admin = localAdmin();
const APP = "http://app.example.test";
const OUTREACH = { id: "integration-outreach-client.apps.example.test", secret: "integration-outreach-secret" };
const GREEN = "trifectateam.example";
const RED = "hellotrifecta.example";
let fx: Fixture;
let owner: Member;
let staff: Member;
let google: GmailMock;
let dns: DnsMock;
let ownerBefore: number | null;
let own: number;
let other: number; // a client account of the same agency
let logged: unknown[][] = [];

const EMAIL: OutgoingEmail = {
  to: "maria@harborair.example",
  subject: "About harborair.example",
  body: "Hi Harbor Air team,\n\nOn the 7 pages we read on your site, we did not find a way to book online.\n\nPriya Nand, Trifecta, PO Box 2210, Tampa, FL 33601. This is a sales email from Trifecta.",
  unsubscribeUrl: "https://app.example.test/u/tok-1",
};

const as = (member: Member) => {
  session.client = member.client;
  session.redirectedTo = null;
};
// an action that redirects answers nothing; one that refuses answers its words
async function leaving(run: () => Promise<unknown>): Promise<{ to: string | null; refused: unknown }> {
  const refused = await run().catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  return { to: session.redirectedTo, refused };
}
// the sign-in page: the person picks the account and allows; the browser comes back to the callback with the member's session
async function signIn(member: Member, authUrl: string): Promise<string> {
  const page = await fetch(authUrl, { redirect: "manual" });
  expect(page.status).toBe(302);
  session.client = member.client;
  const response = await GET(new NextRequest(page.headers.get("location")!));
  expect(response.status).toBe(303);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const to = new URL(response.headers.get("location")!);
  return to.pathname + to.search;
}
const sending = (query: string) => `/clients/${own}/settings/sending?${query}`;
const mailboxes = async () => ok(await admin.from("sender_mailboxes").select("*").eq("client_id", own).order("id"), "read the mailboxes");
const domainId = async (domain: string) => ok(await admin.from("sender_domains").select("id").eq("client_id", own).eq("domain", domain).single(), "read the domain").id;
const secretOf = async (mailboxId: number) => {
  const { data, error } = await admin.rpc("sender_mailbox_secret_read", { p_client_id: own, p_mailbox_id: mailboxId });
  if (error) throw new Error(`could not read Vault: ${error.code}`);
  return data;
};
// "Connect a mailbox" for the owner, signed in at Google as `address`; where the browser ends up
async function connect(first: string, last: string, address: string): Promise<{ page: string; id: number }> {
  as(owner);
  const domain = await domainId(GREEN);
  const started = await leaving(() => addMailbox({ client_id: own, domain_id: domain, person_id: owner.id, first_name: first, last_name: last }));
  expect(started.refused).toBeNull();
  google.accountEmail = address;
  const page = await signIn(owner, started.to!);
  return { page, id: (await mailboxes()).at(-1)!.id };
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("OUTREACH_GOOGLE_CLIENT_ID", OUTREACH.id);
  vi.stubEnv("OUTREACH_GOOGLE_CLIENT_SECRET", OUTREACH.secret);
  vi.stubEnv("GOOGLE_CLIENT_ID", "integration-main-google-client"); // the main app: never used for a mailbox
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "integration-main-google-secret");
  google = await startGmailMock({ clientId: OUTREACH.id, clientSecret: OUTREACH.secret });
  dns = await startDnsMock();
  workspaceDomain(dns, GREEN);
  workspaceDomain(dns, RED, ["dkim", "dmarc"]);
  fx = await Fixture.create(admin);
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Trifecta ${randomUUID().slice(0, 6)}`, pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  other = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Client ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull(); // Trifecta's agency, for this file
  owner = await fx.owner();
  staff = await fx.member("staff", [own]);
}, 60_000);
beforeEach(() => {
  google.consent = "allow";
  google.grant = null;
  google.omitRefreshToken = false;
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(() => {
  vi.restoreAllMocks();
  // no log line names a token, a code from Google, a secret or an address (codes and ids only)
  const text = JSON.stringify(logged);
  for (const secret of [...google.refreshTokens, ...google.accessTokens, OUTREACH.secret]) expect(text).not.toContain(secret);
  expect(text).not.toMatch(/4\/[A-Za-z0-9_-]{20,}|@trifectateam/);
});
afterAll(async () => {
  expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull(); // the setting as it was
  await fx?.cleanup();
  await google?.close();
  await dns?.close();
  vi.unstubAllEnvs();
}, 60_000);

test("Add a domain checks its records live: a Google Workspace domain passes, one without DKIM and DMARC fails; Check again looks again", async () => {
  as(owner);
  const green = await addSenderDomain({ client_id: own, domain: ` www.${GREEN.toUpperCase()}. ` });
  expect(green).toEqual({ ok: true, data: { id: expect.any(Number), status: "passing" } });
  expect(dns.asked).toEqual(expect.arrayContaining([`MX ${GREEN}`, `TXT ${GREEN}`, `TXT google._domainkey.${GREEN}`, `TXT _dmarc.${GREEN}`]));
  const red = await addSenderDomain({ client_id: own, domain: RED });
  expect(red).toEqual({ ok: true, data: { id: expect.any(Number), status: "failing" } });
  const row = ok(await admin.from("sender_domains").select("records, status, passed_at").eq("id", red.ok ? red.data.id : 0).single(), "read the red domain");
  expect(row).toEqual({ records: { mx: true, spf: true, dkim: false, dmarc: null }, status: "failing", passed_at: null });

  // the owner adds the two missing records, and Check again finds them
  workspaceDomain(dns, RED);
  expect(await checkSenderDomain({ client_id: own, id: await domainId(RED) })).toEqual({ ok: true, data: { status: "passing" } });
  // a DNS server that does not answer is never "not found": nothing is saved and the owner is told to try again
  dns.failing.add(`_dmarc.${RED}`);
  expect(await checkSenderDomain({ client_id: own, id: await domainId(RED) })).toEqual({ ok: false, error: "The records could not be looked up just now. Try again in a minute." });
  dns.failing.clear();
  expect(ok(await admin.from("sender_domains").select("status").eq("id", await domainId(RED)).single(), "read it").status).toBe("passing");

  expect(await addSenderDomain({ client_id: own, domain: GREEN })).toMatchObject({ ok: false, fieldErrors: { domain: "This domain is already here." } });
  expect(await addSenderDomain({ client_id: own, domain: "gmail.com" })).toMatchObject({ ok: false, fieldErrors: { domain: expect.stringContaining("free email domain") } });
  expect(await addSenderDomain({ client_id: other, domain: "clientteam.example" })).toEqual({ ok: false, error: CODE_MESSAGES.OB001 });
  as(staff);
  expect(await addSenderDomain({ client_id: own, domain: "staff.example" })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await checkSenderDomain({ client_id: own, id: await domainId(GREEN) })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  as(owner);
  expect(await removeSenderDomain({ client_id: own, id: await domainId(RED) })).toEqual({ ok: true, data: { id: expect.any(Number) } });
});

test("a sender's first name with a word prospecting email never uses (\"Fund\") is refused at connect, before anything is made", async () => {
  as(owner);
  const statesBefore = fx.oauthStates(owner.id);
  const domain = await domainId(GREEN); // a domain that passes: only the name stops it
  const refused = await leaving(() => addMailbox({ client_id: own, domain_id: domain, person_id: owner.id, first_name: "Fund", last_name: "Hale" }));
  expect(refused.to).toBeNull();
  expect(refused.refused).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { first_name: expect.stringContaining('the word "fund"') } });
  // in any case and form, and in the last name too (it is in every email's footer)
  for (const [first, last] of [["FUNDING", "Hale"], ["Jordan", "Creditor"]] as const) {
    const again = await leaving(() => addMailbox({ client_id: own, domain_id: domain, person_id: owner.id, first_name: first, last_name: last }));
    expect(again.refused).toMatchObject({ ok: false, fieldErrors: expect.any(Object) });
  }
  expect(await mailboxes()).toEqual([]);
  expect(fx.oauthStates(owner.id)).toBe(statesBefore);
  expect(google.authorizations).toHaveLength(0);
});

test("Connect: the outreach workspace's own app with both scopes; the callback keeps the mailbox's own token and reads it once", async () => {
  const before = google.tokenRequests.length;
  as(owner);
  const started = await leaving(() => addMailbox({ client_id: own, domain_id: 0, person_id: owner.id, first_name: "Jordan", last_name: "Hale" }));
  expect(started).toEqual({ to: null, refused: expect.objectContaining({ ok: false }) }); // domain 0: a refusal in words, nothing made
  const domain = await domainId(GREEN);
  const go = await leaving(() => addMailbox({ client_id: own, domain_id: domain, person_id: owner.id, first_name: " Jordan ", last_name: "Hale" }));
  const asked = Object.fromEntries(new URL(go.to!).searchParams);
  expect(asked).toMatchObject({
    client_id: OUTREACH.id, // the outreach workspace's Internal app, never the main app
    redirect_uri: `${APP}/api/oauth/google/callback`,
    scope: `${OUTREACH_SCOPES.send} ${OUTREACH_SCOPES.read} openid email`,
    access_type: "offline",
    prompt: "consent",
  });
  expect(asked.state).toMatch(new RegExp(`^${own}\\.[A-Za-z0-9_-]{43}$`));
  const [waiting] = await mailboxes();
  expect(waiting).toMatchObject({ status: "connecting", readable: false, address: null, first_name: "Jordan", last_name: "Hale", person_id: owner.id, cap_today: 0 });

  google.accountEmail = `Jordan@${GREEN}`;
  google.historyId = "981";
  expect(await signIn(owner, go.to!)).toBe(sending("connected=mailbox"));
  const [box] = await mailboxes();
  expect(box).toMatchObject({ status: "connected", readable: true, address: `jordan@${GREEN}`, history_id: "981", connected_by: owner.id, paused_reason: null });
  expect(await secretOf(box!.id)).toBe(google.refreshTokens.at(-1));
  expect(superuserQuery(`select count(*)::int as n from vault.secrets where name = 'mbx_${own}_${box!.id}'`)).toEqual([{ n: 1 }]);
  // the code went to the outreach app's token endpoint; the profile was read with the access token of that answer, once
  expect(google.tokenRequests.slice(before)).toEqual([expect.objectContaining({ grant_type: "authorization_code", client_id: OUTREACH.id, client_secret: "<secret>" })]);
  expect(google.profileReads).toEqual([google.accessTokens.at(-1)]);
  expect(fx.oauthStates(owner.id)).toBe(0);
});

test("the callback refuses an address on another domain, a second address for a connected mailbox, unticked scopes and an unreadable mailbox", async () => {
  // signed in as an address on another domain: nothing kept
  const wrong = await connect("Priya", "Nand", "priya@elsewhere.example");
  expect(wrong.page).toBe(sending("error=domain"));
  expect((await mailboxes()).at(-1)).toMatchObject({ status: "connecting", address: null, readable: false });
  expect(await secretOf(wrong.id)).toBeNull();
  // Reconnect as the right address: connected
  as(owner);
  const again = await leaving(() => connectMailbox({ client_id: own, mailbox_id: wrong.id }));
  google.accountEmail = `priya@${GREEN}`;
  expect(await signIn(owner, again.to!)).toBe(sending("connected=mailbox"));
  // a connected mailbox reconnects as its own address only
  const other = await leaving(() => connectMailbox({ client_id: own, mailbox_id: wrong.id }));
  google.accountEmail = `jordan@${GREEN}`;
  expect(await signIn(owner, other.to!)).toBe(sending("error=address"));
  expect((await mailboxes()).find((m) => m.id === wrong.id)!.address).toBe(`priya@${GREEN}`);

  // the send scope alone: refused, nothing kept
  google.grant = [OUTREACH_SCOPES.send, "openid", "email"];
  google.newAccount();
  const scopes = await connect("Sam", "Ortiz", `sam@${GREEN}`);
  expect(scopes.page).toBe(sending("error=scopes"));
  expect(await secretOf(scopes.id)).toBeNull();
  // the app cannot read it (Gmail refuses the profile): not connected, not readable
  google.grant = null;
  google.failProfileNext.push({ status: 403, body: { error: { code: 403, message: "Gmail API has not been used", errors: [{ reason: "accessNotConfigured" }] } } });
  as(owner);
  const unread = await leaving(() => connectMailbox({ client_id: own, mailbox_id: scopes.id }));
  expect(await signIn(owner, unread.to!)).toBe(sending("error=unreadable"));
  expect((await mailboxes()).find((m) => m.id === scopes.id)).toMatchObject({ status: "connecting", readable: false });
  // Cancel on the sign-in page
  google.consent = "deny";
  const denied = await leaving(() => connectMailbox({ client_id: own, mailbox_id: scopes.id }));
  expect(await signIn(owner, denied.to!)).toBe(sending("error=denied"));
  // a mailbox never connected can be removed; a connected one stays
  expect(await removeMailbox({ client_id: own, mailbox_id: scopes.id })).toEqual({ ok: true, data: null });
  expect(await removeMailbox({ client_id: own, mailbox_id: wrong.id })).toEqual({ ok: false, error: "A connected mailbox stays: its emails point at it." });
  expect(await removeSenderDomain({ client_id: own, id: await domainId(GREEN) })).toEqual({ ok: false, error: CODE_MESSAGES.OB028 });
});

test("a send through Gmail uses the lead's mailbox's own token, from its person, with both unsubscribe headers", async () => {
  const [jordan, priya] = (await mailboxes()).filter((m) => m.status === "connected");
  expect([jordan!.address, priya!.address]).toEqual([`jordan@${GREEN}`, `priya@${GREEN}`]);
  // a lead of Trifecta's run, whose emails go out from Priya's mailbox
  const run = ok(await admin.from("outbound_runs").insert({ client_id: own, kind: "prospecting", name: "Tampa trades" }).select("id").single(), "make the run").id;
  const lead = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: run, state: "approved", mailbox_id: priya!.id }).select("mailbox_id").single(), "make the lead");
  const sent = google.sent.length;
  const result = await sendFromMailbox(scopedDb(admin, own), lead.mailbox_id!, EMAIL);
  expect(result.providerId).toMatch(/^[0-9a-f]{16}$/);
  const mail = google.sent.at(-1)!;
  expect(google.sent).toHaveLength(sent + 1);
  // the access token came from Priya's own refresh token, exchanged with the outreach app
  expect(google.tokenRequests.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: await secretOf(priya!.id), client_id: OUTREACH.id });
  expect(mail.token).toBe(google.accessTokens.at(-1));
  expect(mail.from).toBe(`"Priya Nand" <priya@${GREEN}>`);
  expect(mail.to).toBe(EMAIL.to);
  expect(mail.subject).toBe(EMAIL.subject);
  expect(mail.body).toBe(EMAIL.body.replace(/\n/g, "\r\n"));
  const header = (name: string) => mail.headers.filter(([key]) => key.toLowerCase() === name.toLowerCase()).map(([, value]) => value);
  expect(header("List-Unsubscribe")).toEqual([`<${EMAIL.unsubscribeUrl}>`]);
  expect(header("List-Unsubscribe-Post")).toEqual(["List-Unsubscribe=One-Click"]);
  expect([...header("Cc"), ...header("Bcc")]).toEqual([]);

  // Jordan's mailbox sends with Jordan's token
  await sendFromMailbox(scopedDb(admin, own), jordan!.id, EMAIL);
  expect(google.tokenRequests.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: await secretOf(jordan!.id) });
  expect(google.sent.at(-1)!.from).toBe(`"Jordan Hale" <jordan@${GREEN}>`);
});

test("an unreadable mailbox cannot send, nor a paused one, one not connected, another client's, or an unsubscribe link that is not https", async () => {
  const [jordan] = (await mailboxes()).filter((m) => m.status === "connected");
  const db = scopedDb(admin, own);
  const code = (promise: Promise<unknown>) => promise.then(() => "sent", (error: unknown) => (error instanceof ProviderError ? `${error.code}:${error.status}` : String(error)));
  const requests = google.requests;
  ok(await admin.from("sender_mailboxes").update({ readable: false }).eq("id", jordan!.id).select("id"), "the poll could not read it");
  expect(await code(sendFromMailbox(db, jordan!.id, EMAIL))).toBe("MAILBOX_UNREADABLE:401");
  ok(await admin.from("sender_mailboxes").update({ readable: true, paused_reason: "A reply called our email spam." }).eq("id", jordan!.id).select("id"), "paused");
  expect(await code(sendFromMailbox(db, jordan!.id, EMAIL))).toBe("MAILBOX_PAUSED:null");
  ok(await admin.from("sender_mailboxes").update({ paused_reason: null }).eq("id", jordan!.id).select("id"), "resumed");
  // tenant separation: another client's handle never finds this mailbox, nor its token
  expect(await code(sendFromMailbox(scopedDb(admin, other), jordan!.id, EMAIL))).toBe("MAILBOX_NOT_CONNECTED:401");
  expect((await scopedDb(admin, other).rpc("sender_mailbox_secret_read", { p_mailbox_id: jordan!.id })).error?.code).toBe("42501");
  // a mailbox that never connected
  as(owner);
  const domain = await domainId(GREEN);
  await leaving(() => addMailbox({ client_id: own, domain_id: domain, person_id: staff.id, first_name: "Ana", last_name: "Ruiz" }));
  expect(await code(sendFromMailbox(db, (await mailboxes()).at(-1)!.id, EMAIL))).toBe("MAILBOX_NOT_CONNECTED:401");
  for (const link of ["http://app.example.test/u/tok-1", "https://app.example.test/u/tok-1>, <mailto:x@y.example", "javascript:alert(1)"]) {
    expect(await code(sendFromMailbox(db, jordan!.id, { ...EMAIL, unsubscribeUrl: link })), link).toBe("MAILBOX_BAD_MESSAGE:400");
  }
  expect(google.requests).toBe(requests); // nothing reached Gmail
  // members never read a token: the function is the service role's only
  expect((await owner.client.rpc("sender_mailbox_secret_read", { p_client_id: own, p_mailbox_id: jordan!.id })).error?.code).toBe("42501");
});

// ---------------------------------------------------------------- fix round 1 (Ruling EN456)

// I2: the restricted-word check guards every send, whatever wrote the row (an owner can call sender_mailbox_add without the action)
test("a sender's name with a restricted word written straight into the database never reaches a From line", async () => {
  const domain = await domainId(GREEN);
  const made = await owner.client.rpc("sender_mailbox_add", { p_client_id: own, p_domain_id: domain, p_person_id: owner.id, p_first_name: "Fund", p_last_name: "Hale" });
  expect(made.error).toBeNull();
  as(owner);
  const go = await leaving(() => connectMailbox({ client_id: own, mailbox_id: made.data! }));
  google.accountEmail = `fund@${GREEN}`;
  expect(await signIn(owner, go.to!)).toBe(sending("connected=mailbox"));
  const requests = google.requests;
  const error = await sendFromMailbox(scopedDb(admin, own), made.data!, EMAIL).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ProviderError);
  expect((error as ProviderError).code).toBe("MAILBOX_NAME_RESTRICTED");
  expect(google.requests).toBe(requests);
  // Task R6c-3 (carry C223): the refusal is that mailbox's: it is paused with the reason, so the gate holds its emails (OB011)
  expect(ok(await admin.from("sender_mailboxes").select("paused_reason").eq("id", made.data!).single(), "the mailbox").paused_reason).toBe(NAME_PAUSED);
  // the last name too
  ok(await admin.from("sender_mailboxes").update({ first_name: "Jordan", last_name: "Lender", paused_reason: null }).eq("id", made.data!).select("id"), "rename");
  expect(((await sendFromMailbox(scopedDb(admin, own), made.data!, EMAIL).catch((e: unknown) => e)) as ProviderError).code).toBe("MAILBOX_NAME_RESTRICTED");
  expect(google.requests).toBe(requests);
});

// M1: an address already another mailbox's is refused before any token is kept
test("a connect as an address that is already another mailbox ends in_use and keeps no token", async () => {
  const taken = await connect("Jo", "Other", `jordan@${GREEN}`);
  expect(taken.page).toBe(sending("error=in_use"));
  expect(await secretOf(taken.id)).toBeNull();
  expect((await mailboxes()).find((m) => m.id === taken.id)).toMatchObject({ status: "connecting", address: null, readable: false });
});

// M2, M7: a name the From line cannot carry, refused at connect before anything is made
test("a sender's name of 60 characters or more, or with a format character, is refused at connect", async () => {
  as(owner);
  const domain = await domainId(GREEN);
  const before = (await mailboxes()).length;
  const long = await leaving(() => addMailbox({ client_id: own, domain_id: domain, person_id: owner.id, first_name: "J".repeat(35), last_name: "H".repeat(30) }));
  expect(long.refused).toMatchObject({ ok: false, fieldErrors: { last_name: "The first and last name together take 59 characters or fewer." } });
  const hidden = await leaving(() => addMailbox({ client_id: own, domain_id: domain, person_id: owner.id, first_name: "Jor\u202Edan", last_name: "Hale" }));
  expect(hidden.refused).toMatchObject({ ok: false, fieldErrors: { first_name: "Use one line, with no hidden characters" } });
  expect((await mailboxes()).length).toBe(before);
  expect(long.to).toBeNull();
  expect(hidden.to).toBeNull();
});

// M3: a mailbox whose token Google refuses is marked unreadable at once (the page then says Broken: reconnect)
test("a mailbox whose token Google stopped, or that Gmail answers 401, is marked unreadable as the send fails", async () => {
  const [jordan, priya] = (await mailboxes()).filter((m) => m.status === "connected" && (m.address === `jordan@${GREEN}` || m.address === `priya@${GREEN}`));
  const db = scopedDb(admin, own);
  google.revoke((await secretOf(jordan!.id))!);
  expect(((await sendFromMailbox(db, jordan!.id, EMAIL).catch((e: unknown) => e)) as ProviderError).code).toBe("GOOGLE_AUTH_REVOKED");
  expect((await mailboxes()).find((m) => m.id === jordan!.id)!.readable).toBe(false);
  google.failNext.push({ status: 401, body: { error: { code: 401, message: "Request had invalid authentication credentials.", errors: [{ reason: "authError" }] } } });
  expect(((await sendFromMailbox(db, priya!.id, EMAIL).catch((e: unknown) => e)) as ProviderError).code).toBe("GMAIL_HTTP_401");
  expect((await mailboxes()).find((m) => m.id === priya!.id)!.readable).toBe(false);
  // any other failure leaves it readable
  ok(await admin.from("sender_mailboxes").update({ readable: true }).eq("id", priya!.id).select("id"), "read again");
  google.failNext.push({ status: 500, body: { error: { code: 500, message: "Backend Error" } } });
  expect(((await sendFromMailbox(db, priya!.id, EMAIL).catch((e: unknown) => e)) as ProviderError).code).toBe("GMAIL_HTTP_500");
  expect((await mailboxes()).find((m) => m.id === priya!.id)!.readable).toBe(true);
});

// M8: a lookup that fails still adds the domain, waiting to be checked again
test("a domain whose lookup fails is added, waiting, with the words to check again", async () => {
  as(owner);
  const domain = "slow-dns.example";
  workspaceDomain(dns, domain);
  dns.failing.add(domain);
  const added = await addSenderDomain({ client_id: own, domain });
  expect(added).toEqual({ ok: true, data: { id: expect.any(Number), status: "waiting", note: "The records could not be looked up just now. Try again in a minute." } });
  expect(ok(await admin.from("sender_domains").select("status, records").eq("id", added.ok ? added.data.id : 0).single(), "read it")).toEqual({ status: "waiting", records: null });
  dns.failing.clear();
  expect(await checkSenderDomain({ client_id: own, id: added.ok ? added.data.id : 0 })).toEqual({ ok: true, data: { status: "passing" } });
});

// M10: every branch the review listed
test("the callback's other outcomes: no lasting access, a workspace admin's block, a state of the other kind or with two mailboxes", async () => {
  const fresh = async (first: string) => {
    as(owner);
    const domain = await domainId(GREEN);
    const started = await leaving(() => addMailbox({ client_id: own, domain_id: domain, person_id: owner.id, first_name: first, last_name: "Case" }));
    return { to: started.to!, id: (await mailboxes()).at(-1)!.id };
  };
  google.accountEmail = `case@${GREEN}`;
  google.omitRefreshToken = true;
  const none = await fresh("Nora");
  expect(await signIn(owner, none.to)).toBe(sending("error=no_refresh_token"));
  google.omitRefreshToken = false;
  google.tokenErrorNext.push("admin_policy_enforced");
  const blocked = await fresh("Abe");
  expect(await signIn(owner, blocked.to)).toBe(sending("error=admin"));
  expect([await secretOf(none.id), await secretOf(blocked.id)]).toEqual([null, null]);

  // a state the member made for the outreach kind, but naming no mailbox or two: refused, nothing read
  const callbackWith = async (provider: string, keys: string[]) => {
    const { data: state, error } = await owner.client.rpc("oauth_state_create", { p_client_id: own, p_provider: provider, p_scopes: keys });
    expect(error).toBeNull();
    session.client = owner.client;
    const response = await GET(new NextRequest(`${APP}/api/oauth/google/callback?state=${own}.${state}&code=4%2Fnot-a-real-code&scope=x`));
    const to = new URL(response.headers.get("location")!);
    return to.pathname + to.search;
  };
  const exchanges = google.tokenRequests.length;
  expect(await callbackWith("outreach", ["gmail"])).toBe(sending("error=state"));
  expect(await callbackWith("outreach", [`mailbox_${none.id}`, `mailbox_${blocked.id}`])).toBe(sending("error=state"));
  expect(google.tokenRequests.length).toBe(exchanges);
  // a main Google state naming a mailbox goes the main way and connects no mailbox
  expect(await callbackWith("google", [`mailbox_${none.id}`])).toMatch(new RegExp(`^/clients/${own}/settings/connections\\?error=`));
  expect((await mailboxes()).find((m) => m.id === none.id)).toMatchObject({ status: "connecting", readable: false });
  expect(await secretOf(none.id)).toBeNull();
});

test("a mailbox whose token is gone cannot send; OB026 and OB027 reach the owner in words", async () => {
  const [priya] = (await mailboxes()).filter((m) => m.address === `priya@${GREEN}`);
  superuserQuery(`delete from vault.secrets where name = 'mbx_${own}_${priya!.id}' returning id`);
  const requests = google.requests;
  expect(((await sendFromMailbox(scopedDb(admin, own), priya!.id, EMAIL).catch((e: unknown) => e)) as ProviderError).code).toBe("MAILBOX_NOT_CONNECTED");
  expect(google.requests).toBe(requests);

  as(owner);
  workspaceDomain(dns, "half-done.example", ["dkim"]);
  const half = await addSenderDomain({ client_id: own, domain: "half-done.example" });
  expect(half).toMatchObject({ ok: true, data: { status: "failing" } });
  const refused = await leaving(() => addMailbox({ client_id: own, domain_id: half.ok ? half.data.id : 0, person_id: owner.id, first_name: "Half", last_name: "Done" }));
  expect(refused.refused).toEqual({ ok: false, error: CODE_MESSAGES.OB026 });
  // the owner signs in with an address on example.test: no outreach domain under it
  expect(await addSenderDomain({ client_id: own, domain: "outreach.example.test" })).toEqual({ ok: false, error: CODE_MESSAGES.OB027 });
});
