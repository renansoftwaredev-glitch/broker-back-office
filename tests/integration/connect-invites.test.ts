// Connect invite links (engine Task 69), end to end against the local Supabase and the Google and Stripe mocks (nothing reaches Google or
// Stripe): an owner makes an invite (createConnectInvite: the member's own session makes it, the server issues the token), the client's
// browser posts the link's one button (POST /c/<token>/start: a fresh state bound to the invite, then the provider's page), and the
// provider sends the browser back to GET /c/callback/<provider> (the state taken once, the invite used, the connection stored for the
// invite's client by the same code as the owner's own connect). No session anywhere on the client's side.
import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { GET as callbackGet } from "@/app/(public)/c/callback/[provider]/route";
import { POST as startPost } from "@/app/(public)/c/[token]/start/route";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { createConnectInvite, revokeConnectInvite } from "@/lib/actions/connections";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { type GoogleMock, startGoogleMock } from "./mocks/google";
import { startStripeMock, type StripeMock } from "./mocks/stripe";

const admin = localAdmin();
const APP = "http://app.example.test";
const GOOGLE_ID = "integration-invite-google";
const GOOGLE_SECRET = "integration-invite-google-secret";
const CONNECT_CLIENT = "ca_integration_invite_client";
let fx: Fixture;
let owner: Member;
let staff: Member;
let google: GoogleMock;
let stripe: StripeMock;
let logged: unknown[][] = [];
const tokens: string[] = [];

async function client(name: string, packKey: string | null = null): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, pack_key: packKey }).select("id").single(), "make a client").id;
  ok(await admin.from("client_assignments").insert({ agency_id: fx.agencyId, client_id: id, user_id: staff.id }).select("client_id"), "assign the staff member");
  return id;
}

// "Send an invite link" as the member: the link, shown once.
async function invite(member: Member, clientId: number, provider: "google" | "stripe") {
  session.client = member.client;
  return createConnectInvite({ client_id: clientId, provider });
}
async function inviteLink(clientId: number, provider: "google" | "stripe" = "google"): Promise<string> {
  const made = await invite(owner, clientId, provider);
  if (!made.ok) throw new Error(`the invite was refused: ${made.error}`);
  const token = new URL(made.data.link).pathname.split("/")[2]!;
  tokens.push(token);
  return token;
}
// The link page's one button, from a browser with no session.
async function start(token: string) {
  session.client = null;
  return startPost(new NextRequest(`${APP}/c/${token}/start`, { method: "POST" }), { params: Promise.resolve({ token }) });
}
async function back(provider: string, query: string) {
  session.client = null;
  return callbackGet(new NextRequest(`${APP}/c/callback/${provider}?${query}`), { params: Promise.resolve({ provider }) });
}
const whereTo = (response: Response) => {
  expect(response.status).toBe(303);
  const to = new URL(response.headers.get("location")!);
  return to.origin === new URL(APP).origin ? to.pathname + to.search : to.href;
};
function privateHeaders(response: Response) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-robots-tag")).toBe("noindex");
}
// Google's page: the person clicks Allow (or Cancel), and Google redirects the browser back.
async function onGooglesPage(authUrl: string): Promise<string> {
  expect(authUrl.startsWith(`${google.url}/o/oauth2/v2/auth?`)).toBe(true);
  const page = await fetch(authUrl, { redirect: "manual" });
  expect(page.status).toBe(302);
  return new URL(page.headers.get("location")!).search.slice(1);
}
const inviteRow = async (clientId: number, provider = "google") =>
  ok(await admin.from("connect_invites").select("id, used_at, revoked_at, account_ref, expires_at").eq("client_id", clientId).eq("provider", provider).order("id"), "read the invites");
const connectionOf = async (clientId: number, provider = "google") =>
  (await admin.from("connections").select("status, account_ref, scopes, connected_by, vault_secret_name").eq("client_id", clientId).eq("provider", provider).maybeSingle()).data;
const inviteStates = (clientId: number) =>
  (superuserQuery(`select count(*)::int as n from private.oauth_states where client_id = ${Number(clientId)} and invite_id is not null`)[0] as { n: number }).n;
const GONE = "This link is no longer active. Ask for a new one.";
// A dead link's button: the branded dead-link page (review M3)
function expectDeadStart(response: Response) {
  privateHeaders(response);
  expect(whereTo(response)).toBe("/c/done");
}
// A state that does not finish at a provider that takes invites: the branded "try once more" page, the link maybe still open (review I3)
function expectRetry(response: Response, provider = "google") {
  privateHeaders(response);
  expect(whereTo(response)).toBe(`/c/done?result=retry&provider=${provider}`);
}
async function expectGone(response: Response) {
  expect(response.status).toBe(404);
  privateHeaders(response);
  expect(await response.text()).toBe(GONE);
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("GOOGLE_CLIENT_ID", GOOGLE_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", GOOGLE_SECRET);
  vi.stubEnv("STRIPE_CONNECT_CLIENT_ID", CONNECT_CLIENT);
  google = await startGoogleMock({ clientId: GOOGLE_ID, clientSecret: GOOGLE_SECRET });
  vi.stubEnv("GOOGLE_BASE_URL", google.url);
  stripe = await startStripeMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  staff = await fx.member("staff");
});
beforeEach(() => {
  google.consent = "allow";
  google.grant = null;
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // logs carry codes and ids only: never a link token, a code, a refresh token or the client secret
  const text = JSON.stringify(logged);
  for (const secret of [...tokens, ...google.refreshTokens, GOOGLE_SECRET]) expect(text).not.toContain(secret);
  expect(text).not.toMatch(/4\/[A-Za-z0-9_-]{20,}|ac_[0-9a-f]{16}/);
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  await google?.close();
  await stripe?.close();
  vi.unstubAllEnvs();
});

test("the invite flow stores the refresh token for the invite's client and marks the connection connected", async () => {
  const c = await client("Invite dental");
  const made = await invite(owner, c, "google");
  if (!made.ok) throw new Error(made.error);
  // the link is the app's own address and the token only (32 random bytes); the database keeps only its hash
  expect(made.data.link).toMatch(new RegExp(`^${APP}/c/[A-Za-z0-9_-]{43}$`));
  const token = new URL(made.data.link).pathname.split("/")[2]!;
  tokens.push(token);
  expect(JSON.stringify(await inviteRow(c))).not.toContain(token);

  const started = await start(token);
  privateHeaders(started);
  const authUrl = whereTo(started);
  const asked = Object.fromEntries(new URL(authUrl).searchParams);
  expect(asked).toMatchObject({
    client_id: GOOGLE_ID,
    redirect_uri: `${APP}/c/callback/google`,
    response_type: "code",
    scope: `${GOOGLE_SCOPES.gmail} ${GOOGLE_SCOPES.calendar} ${GOOGLE_SCOPES.busy} openid email`, // what the card's own Connect asks for (review I2; busy times: Task R5b-1)
    access_type: "offline",
    prompt: "consent",
  });
  expect(asked.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(inviteStates(c)).toBe(1);

  const done = await back("google", await onGooglesPage(authUrl));
  privateHeaders(done);
  expect(whereTo(done)).toBe("/c/done?result=connected&provider=google");
  expect(await connectionOf(c)).toEqual({
    status: "connected",
    account_ref: google.accountEmail,
    scopes: [GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.calendar, GOOGLE_SCOPES.busy],
    connected_by: null, // no member connected it: the client did, through the invite
    vault_secret_name: `conn_google_${c}`,
  });
  const { data: secret } = await admin.rpc("connection_secret_read", { p_client_id: c, p_name: `conn_google_${c}` });
  expect(secret).toBe(google.refreshTokens.at(-1));
  const [row] = await inviteRow(c);
  expect(row!.used_at).not.toBeNull();
  expect(row!.account_ref).toBe(google.accountEmail);
  expect(inviteStates(c)).toBe(0);
  const audit = ok(await admin.from("audit_log").select("action, after").eq("client_id", c).like("action", "connection.%").order("id"), "read the audit");
  expect(audit).toEqual([
    { action: "connection.invite_created", after: { provider: "google" } },
    { action: "connection.connected_by_invite", after: { provider: "google" } },
  ]);

  // the link works once: its page's button now leads to the dead-link page, and a reload of the callback stores nothing more
  expectDeadStart(await start(token));
  expectRetry(await back("google", `code=again&state=${asked.state}`));
  expect(google.tokenRequests.filter((r) => r.grant_type === "authorization_code")).toHaveLength(1);
});

test("an expired, used or revoked invite answers 404 and stores nothing", async () => {
  const c = await client("Invite gone");
  // revoked: "Cancel the invite"
  const revoked = await inviteLink(c);
  const [first] = await inviteRow(c);
  session.client = owner.client;
  expect(await revokeConnectInvite({ id: first!.id })).toEqual({ ok: true, data: { id: first!.id } });
  expectDeadStart(await start(revoked));
  // replaced: a second invite cancels the first link
  const older = await inviteLink(c);
  const newer = await inviteLink(c);
  expectDeadStart(await start(older));
  // expired: past its 7 days
  superuserExec(`update public.connect_invites set expires_at = now() - interval '1 second' where client_id = ${c}`);
  expectDeadStart(await start(newer));
  // never made, or not a token at all
  expectDeadStart(await start(randomBytes(32).toString("base64url")));
  expectDeadStart(await start("not-a-token"));
  expect(inviteStates(c)).toBe(0);
  expect(await connectionOf(c)).toBeNull();
});

test("the callback refuses a state made for another invite, a member's state, or another provider's state", async () => {
  const c = await client("Invite states");
  const token = await inviteLink(c);
  const authUrl = whereTo(await start(token));
  const query = await onGooglesPage(authUrl);
  // a state that no invite made
  expectRetry(await back("google", `code=x&state=${randomBytes(32).toString("base64url")}`));
  // the state of a member's own Connect Google (Task 20): never usable without that member's session
  session.client = owner.client;
  const { data: memberState } = await owner.client.rpc("oauth_state_create", { p_client_id: c, p_provider: "google", p_scopes: ["gmail"] });
  expectRetry(await back("google", `code=x&state=${memberState}`));
  expect(fx.oauthStates(owner.id)).toBe(1); // the member's state is left as it was
  // the Google invite's state brought to Stripe's callback: not taken, nothing stored (review M1)
  expectRetry(await back("stripe", query), "stripe");
  expect(await connectionOf(c, "stripe")).toBeNull();
  // an unknown provider, or a state of the wrong shape: the plain 404
  await expectGone(await back("twilio", query));
  await expectGone(await back("google", "code=x&state=short"));
  expect(await connectionOf(c)).toBeNull();
  // the state was left for its own provider, so Google's callback still connects
  expect(whereTo(await back("google", query))).toBe("/c/done?result=connected&provider=google");
});

test("a Cancel on Google's page connects nothing and leaves the invite open for another try", async () => {
  const c = await client("Invite cancel");
  const token = await inviteLink(c);
  google.consent = "deny";
  const cancelled = await back("google", await onGooglesPage(whereTo(await start(token))));
  expect(whereTo(cancelled)).toBe("/c/done?result=cancelled&provider=google");
  expect(await connectionOf(c)).toBeNull();
  expect((await inviteRow(c))[0]!.used_at).toBeNull();
  google.consent = "allow";
  expect(whereTo(await back("google", await onGooglesPage(whereTo(await start(token)))))).toBe("/c/done?result=connected&provider=google");
});

test("a try that did not connect opens the invite again: every permission unticked, then a second try connects", async () => {
  const c = await client("Invite unticked");
  const token = await inviteLink(c);
  google.newAccount(); // an account that never allowed this app anything (include_granted_scopes adds nothing)
  google.grant = []; // the person unticks every box on Google's page and presses Allow
  const refused = await back("google", await onGooglesPage(whereTo(await start(token))));
  expect(whereTo(refused)).toBe("/c/done?result=scopes&provider=google");
  expect(await connectionOf(c)).toBeNull();
  const [row] = await inviteRow(c);
  expect(row!.used_at).toBeNull(); // the same link works again
  expect(logged).toContainEqual(["connect invite: not connected", { code: "GOOGLE_SCOPES_REFUSED", clientId: c }]);
  google.grant = null;
  expect(whereTo(await back("google", await onGooglesPage(whereTo(await start(token)))))).toBe("/c/done?result=connected&provider=google");
  expect((await inviteRow(c)).filter((i) => i.used_at === null && i.revoked_at === null)).toHaveLength(0);
});

test("a state past its 10 minutes sends the client to try once more, and the invite stays open", async () => {
  const c = await client("Invite slow");
  const token = await inviteLink(c);
  const query = await onGooglesPage(whereTo(await start(token)));
  superuserExec(`update private.oauth_states set expires_at = now() - interval '1 second' where client_id = ${c} and invite_id is not null`);
  expectRetry(await back("google", query));
  expect((await inviteRow(c))[0]!.used_at).toBeNull();
  expect(await connectionOf(c)).toBeNull();
});

test("a Stripe invite keeps only the account id, and is refused for a funding or credit-repair client", async () => {
  const c = await client("Invite shop");
  const token = await inviteLink(c, "stripe");
  const authUrl = whereTo(await start(token));
  expect(authUrl.startsWith("https://connect.stripe.com/oauth/authorize?")).toBe(true);
  const asked = Object.fromEntries(new URL(authUrl).searchParams);
  expect(asked).toMatchObject({ response_type: "code", client_id: CONNECT_CLIENT, scope: "read_write", redirect_uri: `${APP}/c/callback/stripe` });
  const code = `ac_${randomBytes(8).toString("hex")}`;
  const account = `acct_${randomBytes(8).toString("hex")}`;
  stripe.codes.set(code, account);
  expect(whereTo(await back("stripe", `code=${code}&scope=read_write&state=${asked.state}`))).toBe("/c/done?result=connected&provider=stripe");
  expect(await connectionOf(c, "stripe")).toEqual({ status: "connected", account_ref: account, scopes: ["read_write"], connected_by: null, vault_secret_name: null });
  expect((await inviteRow(c, "stripe"))[0]!.account_ref).toBe(account);

  for (const pack of ["funding", "credit-repair"]) {
    const refused = await invite(owner, await client(`Invite ${pack}`, pack), "stripe");
    expect(refused).toEqual({ ok: false, error: CODE_MESSAGES.PY001 });
  }
});

test("only owners and admins make or cancel an invite, and only for a provider that takes one", async () => {
  const c = await client("Invite staff");
  expect(await invite(staff, c, "google")).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  session.client = staff.client;
  expect((await createConnectInvite({ client_id: c, provider: "calendly" as "google" })).ok).toBe(false);
  await inviteLink(c);
  const [row] = await inviteRow(c);
  session.client = staff.client;
  expect(await revokeConnectInvite({ id: row!.id })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect((await inviteRow(c))[0]!.revoked_at).toBeNull();
});
