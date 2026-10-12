// The Google connection end to end against the local Supabase and a mock of Google (engine Task 20): Connect Google (the action makes a
// session-bound state and sends the owner to Google's page), Google's redirect back to GET /api/oauth/google/callback (the refresh token to
// Vault, the connection marked connected, held runs woken), the access token a step asks for, and the engine's poll seam. The callback
// runs as it does behind the proxy: with the signed-in member's own Supabase session (createServerSupabase is that member's client here).
// Nothing reaches Google: GOOGLE_BASE_URL points at the mock for the whole file.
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
import { startGoogleConnect } from "@/lib/actions/connections";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import { POLLS, type PollSpec } from "@/lib/automation/polls";
import { googleAccessToken } from "@/lib/connectors/google/oauth";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import type { Tables } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type GoogleMock, startGoogleMock } from "./mocks/google";

const admin = localAdmin();
const APP = "http://app.example.test";
const CLIENT_ID = "integration-google-client";
const CLIENT_SECRET = "integration-google-secret";
let fx: Fixture;
let owner: Member;
let admin2: Member; // an admin of the same agency: another user
let google: GoogleMock;
let logged: unknown[][] = [];

async function client(name: string): Promise<number> {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
}

// Connect Google as the member: the action answers only when it refuses; otherwise it redirects to Google's page.
async function startConnect(member: Member, clientId: number, scopes: ("gmail" | "calendar" | "gbp")[] = ["gmail", "calendar"]) {
  session.client = member.client;
  session.redirectedTo = null;
  const refused = await startGoogleConnect({ client_id: clientId, scopes }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect Google was refused: ${JSON.stringify(refused)}`);
  return session.redirectedTo!;
}
// Google's page: the person clicks Allow (or Cancel), and Google redirects the browser back to the callback.
async function onGooglesPage(authUrl: string): Promise<string> {
  expect(authUrl.startsWith(`${google.url}/o/oauth2/v2/auth?`)).toBe(true);
  const page = await fetch(authUrl, { redirect: "manual" });
  expect(page.status).toBe(302);
  return page.headers.get("location")!;
}
// The browser opens the callback with the member's session, as the proxy lets it through; where it is sent next.
async function callback(member: Member, url: string): Promise<string> {
  session.client = member.client;
  const response = await GET(new NextRequest(url));
  expect(response.status).toBe(303);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const to = new URL(response.headers.get("location")!);
  return to.pathname + to.search;
}
const connect = async (member: Member, clientId: number) => callback(member, await onGooglesPage(await startConnect(member, clientId)));

const connectionOf = async (clientId: number) =>
  (await admin.from("connections").select("*").eq("client_id", clientId).eq("provider", "google").maybeSingle()).data as Tables<"connections"> | null;
async function vaultOf(clientId: number): Promise<string | null> {
  const { data, error } = await admin.rpc("connection_secret_read", { p_client_id: clientId, p_name: `conn_google_${clientId}` });
  if (error) throw new Error(`could not read Vault: ${error.code}`);
  return data;
}
const page = (clientId: number, query: string) => `/clients/${clientId}/settings/connections?${query}`;
const exchanges = () => google.tokenRequests.filter((r) => r.grant_type === "authorization_code").length;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  google = await startGoogleMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  admin2 = await fx.member("admin");
  // Events left by earlier runs or the demo seed would fill the first ticks' matching: match them now, once.
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  google.consent = "allow";
  google.grant = null;
  google.omitRefreshToken = false;
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // no log line names a token, a code or a secret (carry 4): codes and ids only
  const text = JSON.stringify(logged);
  for (const secret of [...google.refreshTokens, ...google.accessTokens, CLIENT_SECRET]) expect(text).not.toContain(secret);
  expect(text).not.toMatch(/4\/[A-Za-z0-9_-]{20,}/);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await google.close();
  vi.unstubAllEnvs();
});

test("the callback stores the refresh token in Vault and marks the connection connected", async () => {
  const c = await client("Google connect");
  const authUrl = await startConnect(owner, c);
  // the action asked for a state of this owner's, sent the owner to Google's page with offline access, consent and both scopes
  expect(fx.oauthStates(owner.id)).toBe(1);
  const asked = Object.fromEntries(new URL(authUrl).searchParams);
  expect(asked).toMatchObject({
    client_id: CLIENT_ID,
    redirect_uri: `${APP}/api/oauth/google/callback`,
    response_type: "code",
    scope: `${GOOGLE_SCOPES.gmail} ${GOOGLE_SCOPES.calendar} openid email`, // EN96: the account address comes with the token answer
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
  });
  expect(asked.state).toMatch(new RegExp(`^${c}\\.[A-Za-z0-9_-]{43}$`));

  expect(await callback(owner, await onGooglesPage(authUrl))).toBe(page(c, "connected=google"));
  const row = (await connectionOf(c))!;
  expect({ ...row, scopes: [...row.scopes].sort() }).toMatchObject({
    status: "connected",
    scopes: [GOOGLE_SCOPES.calendar, GOOGLE_SCOPES.gmail],
    vault_secret_name: `conn_google_${c}`,
    connected_by: owner.id,
    last_error_code: null,
    next_poll_at: expect.any(String), // the calendar poll (Task 22) starts at once
  });
  expect(await vaultOf(c)).toBe(google.refreshTokens.at(-1));
  expect(fx.oauthStates(owner.id)).toBe(0); // the state is spent
  expect(google.tokenRequests.at(-1)).toMatchObject({ grant_type: "authorization_code", redirect_uri: `${APP}/api/oauth/google/callback`, client_id: CLIENT_ID, client_secret: "<secret>" });
  const audit = ok(await admin.from("audit_log").select("action, after, actor_user_id").eq("client_id", c).order("id"), "read the audit");
  // Task 21: with Gmail allowed and no email sender chosen, Gmail became the client's sender (a settings row the system wrote)
  expect(audit.map((a) => [a.action, a.actor_user_id])).toEqual([["client.created", null], ["connection.connected", owner.id], ["settings.messaging_settings.insert", null]]);
  expect(audit.find((a) => a.action === "connection.connected")).toEqual({ action: "connection.connected", after: { provider: "google" }, actor_user_id: owner.id });
  expect(audit.find((a) => a.action === "settings.messaging_settings.insert")!.after).toMatchObject({ email_provider: "gmail" });

  // a step's access token comes from that refresh token, exchanged with Google's token endpoint
  expect(await googleAccessToken(scopedDb(admin, c))).toBe(google.accessTokens.at(-1));
  expect(google.tokenRequests.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: google.refreshTokens.at(-1) });
});

test("a state made by another user is refused and nothing is stored", async () => {
  const c = await client("Foreign state");
  const back = await onGooglesPage(await startConnect(owner, c));
  const before = exchanges();
  // another member of the same agency (an admin who could connect Google themselves) opens the owner's callback address
  expect(await callback(admin2, back)).toBe(page(c, "error=state"));
  expect(await connectionOf(c)).toBeNull();
  expect(await vaultOf(c)).toBeNull();
  expect(exchanges()).toBe(before); // no code was exchanged for it
  // the owner's own state was not spent by that attempt
  expect(fx.oauthStates(owner.id)).toBe(1);
  expect(await callback(owner, back)).toBe(page(c, "connected=google"));
});

test("a used state is refused the second time; an expired one too", async () => {
  const c = await client("Used state");
  const back = await onGooglesPage(await startConnect(owner, c));
  expect(await callback(owner, back)).toBe(page(c, "connected=google"));
  const stored = await vaultOf(c);
  const before = exchanges();
  expect(await callback(owner, back)).toBe(page(c, "error=state"));
  expect(exchanges()).toBe(before); // the code is not sent again
  expect(await vaultOf(c)).toBe(stored);

  const c2 = await client("Expired state");
  const late = await onGooglesPage(await startConnect(owner, c2));
  fx.expireOauthStates(owner.id);
  expect(await callback(owner, late)).toBe(page(c2, "error=state"));
  expect(await connectionOf(c2)).toBeNull();
  expect(await vaultOf(c2)).toBeNull();
  expect(fx.oauthStates(owner.id)).toBe(0);

  // a state address that was not made here at all goes back to the client list, with nothing stored
  expect(await callback(owner, `${APP}/api/oauth/google/callback?code=4%2Fx&state=forged`)).toBe("/clients?error=state");
});

test("reconnecting resumes runs held for Google", async () => {
  const c = await client("Held for Google");
  ok(await admin.from("messaging_settings").insert({ client_id: c, email_provider: "gmail" }).select("client_id"), "send email through Gmail");
  expect(await connect(owner, c)).toBe(page(c, "connected=google"));
  // a Gmail sender as Task 21 makes one: an access token for the client's Google connection, then the send (recorded here)
  const mail = fakeEmail();
  const gmail = {
    async send(input: Parameters<typeof mail.sender.send>[0]) {
      await googleAccessToken(scopedDb(admin, input.clientId));
      return mail.sender.send(input);
    },
  };
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_mail01", type: "action", kind: "send_email", params: { subject: "Your request", body: "Thanks for your request." }, purpose: "transactional" }],
  };
  const { workflowId } = await publishWorkflow(fx, { id: c }, def);
  ok(await admin.from("contacts").insert({ client_id: c, first_name: "Ana", email: "ana@example.test" }).select("id"), "make a contact");

  // Google stops the refresh token (a Testing app's 7 days, or the owner revoked it): the step holds for a reconnect
  google.revoke((await vaultOf(c))!);
  await tick({ providers: { email: gmail } });
  const held = ok(await admin.from("enrollments").select("id, status, error_code, wait").eq("workflow_id", workflowId).single(), "read the run");
  expect([held.status, held.error_code, (held.wait as { provider?: string }).provider]).toEqual(["active", "CONNECTION_INVALID", "google"]);
  expect(await connectionOf(c)).toMatchObject({ status: "invalid", last_error_code: "GOOGLE_AUTH_REVOKED" });
  expect(mail.sent).toHaveLength(0);

  // the owner connects Google again: the held run is due at once, and the next tick sends with the new token
  expect(await connect(owner, c)).toBe(page(c, "connected=google"));
  expect(await connectionOf(c)).toMatchObject({ status: "connected", last_error_code: null });
  const woken = ok(await admin.from("enrollments").select("next_run_at").eq("id", held.id).single(), "read the run");
  expect(Date.parse(woken.next_run_at!)).toBeLessThanOrEqual(Date.now() + 1_000);
  await tick({ providers: { email: gmail } });
  expect(mail.sent).toHaveLength(1);
  expect(ok(await admin.from("enrollments").select("status").eq("id", held.id).single(), "read the run").status).toBe("completed");
  expect(google.tokenRequests.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: await vaultOf(c) });
});

test("a poll runs on its interval and saves its cursor under a lease", async () => {
  const c = await client("Polled");
  const seen: { cursor: string | null; leased: boolean }[] = [];
  let answer: () => Promise<{ cursor: string | null }> = async () => ({ cursor: `cursor-${seen.length}` });
  const spec: PollSpec = {
    provider: "google",
    everyMs: 60_000,
    async run({ connection, db, now }) {
      if (connection.client_id !== c) return { cursor: connection.poll_cursor }; // only this test's client
      const leased = ok(await db.select("connections", "poll_locked_until").eq("id", connection.id).single(), "read the lease") as { poll_locked_until: string | null };
      seen.push({ cursor: connection.poll_cursor, leased: Date.parse(leased.poll_locked_until!) > now });
      return answer();
    },
  };
  POLLS.push(spec);
  try {
    expect(await connect(owner, c)).toBe(page(c, "connected=google"));
    expect(Date.parse((await connectionOf(c))!.next_poll_at!)).toBeLessThanOrEqual(Date.now() + 1_000); // a new connection polls soon

    await tick();
    expect(seen).toEqual([{ cursor: null, leased: true }]);
    let row = (await connectionOf(c))!;
    expect([row.poll_cursor, row.poll_locked_until, row.last_error_code]).toEqual(["cursor-1", null, null]);
    expect(Date.parse(row.next_poll_at!) - Date.now()).toBeGreaterThan(50_000); // its interval

    await tick(); // not due yet
    expect(seen).toHaveLength(1);

    const due = async () => ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", c).select("id"), "make the poll due");
    await due();
    await tick();
    expect(seen.at(-1)).toEqual({ cursor: "cursor-1", leased: true });
    expect((await connectionOf(c))!.poll_cursor).toBe("cursor-2");

    // a failed poll keeps its cursor and stores a code; Google stopping the connection marks it invalid and polling stops
    answer = () => Promise.reject(new ProviderError("GOOGLE_HTTP_503", 503, true, null));
    await due();
    await tick();
    row = (await connectionOf(c))!;
    expect([row.status, row.poll_cursor, row.last_error_code, row.poll_locked_until]).toEqual(["connected", "cursor-2", "GOOGLE_HTTP_503", null]);
    expect(logged).toContainEqual(["engine: a poll failed", { code: "GOOGLE_HTTP_503", connectionId: row.id, clientId: c }]);

    answer = () => Promise.reject(new ProviderError("GOOGLE_AUTH_REVOKED", 401, false, null));
    await due();
    await tick();
    row = (await connectionOf(c))!;
    expect([row.status, row.poll_cursor, row.last_error_code]).toEqual(["invalid", "cursor-2", "GOOGLE_AUTH_REVOKED"]);
    const polls = seen.length;
    await due();
    await tick();
    expect(seen).toHaveLength(polls); // an invalid connection is not polled
  } finally {
    POLLS.splice(POLLS.indexOf(spec), 1);
  }
});

test("a connection that cannot be saved leaves no secret behind (fix round 1, M2)", async () => {
  const c = await client("Not saved");
  const allow = fx.refuseConnected(c);
  let back: string;
  try {
    back = await connect(owner, c);
  } finally {
    allow();
  }
  expect(back).toBe(page(c, "error=google"));
  expect(logged).toContainEqual(["google callback: not saved", { code: "DB_P0001", clientId: c }]);
  // the token is in Vault only under a row of its own (not connected, so never used), whose delete removes it: Disconnect and a client
  // delete find it
  const row = (await connectionOf(c))!;
  expect(row).toMatchObject({ status: "pending", vault_secret_name: `conn_google_${c}`, connected_by: null });
  expect(await vaultOf(c)).toBe(google.refreshTokens.at(-1));
  ok(await admin.from("connections").delete().eq("id", row.id).select("id"), "delete the row");
  expect(await vaultOf(c)).toBeNull();
  // the next try connects
  expect(await connect(owner, c)).toBe(page(c, "connected=google"));
  expect(await vaultOf(c)).toBe(google.refreshTokens.at(-1));
});

test("a token answer without a refresh token stores nothing and asks the owner to connect again (EN87)", async () => {
  const c = await client("No refresh token");
  google.omitRefreshToken = true;
  expect(await connect(owner, c)).toBe(page(c, "error=no_refresh_token"));
  expect(await connectionOf(c)).toBeNull();
  expect(await vaultOf(c)).toBeNull();
  expect(logged).toContainEqual(["google callback: no connection", { code: "GOOGLE_NO_REFRESH_TOKEN", clientId: c }]);
});

test("Cancel on Google's page, or no permission left ticked, stores nothing", async () => {
  const c = await client("Denied");
  google.consent = "deny";
  const back = await onGooglesPage(await startConnect(owner, c));
  expect(new URL(back).searchParams.get("error")).toBe("access_denied");
  expect(await callback(owner, back)).toBe(page(c, "error=denied"));
  expect(fx.oauthStates(owner.id)).toBe(0); // spent: going back to Google's page needs a new Connect
  expect(await connectionOf(c)).toBeNull();

  google.consent = "allow";
  google.newAccount();
  google.grant = ["openid"]; // a Google account that never allowed this app anything, and the person unticked both of ours
  expect(await connect(owner, c)).toBe(page(c, "error=scopes"));
  expect(await connectionOf(c)).toBeNull();
  expect(await vaultOf(c)).toBeNull();
});

test("Connect Google fails closed in plain words while Google is not set up: no state, no redirect (EN88)", async () => {
  const c = await client("Not set up");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
  session.client = owner.client;
  session.redirectedTo = null;
  expect(await startGoogleConnect({ client_id: c, scopes: ["gmail"] })).toEqual({ ok: false, error: "Google is not set up yet, so it cannot be connected. Ask whoever runs the app." });
  expect(session.redirectedTo).toBeNull();
  expect(fx.oauthStates(owner.id)).toBe(0);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
});

test("a demo agency never reaches Google: Connect is refused, and its connections are never polled", async () => {
  const demo = await Fixture.create(admin);
  try {
    ok(await admin.from("agencies").update({ is_demo: true }).eq("id", demo.agencyId).select("id"), "make the agency a demo");
    const demoOwner = await demo.owner();
    const c = ok(await admin.from("clients").insert({ agency_id: demo.agencyId, name: "Demo client" }).select("id").single(), "make a demo client").id;
    session.client = demoOwner.client;
    session.redirectedTo = null;
    expect(await startGoogleConnect({ client_id: c, scopes: ["gmail", "calendar"] })).toEqual({ ok: false, error: CODE_MESSAGES.EN004 });
    expect(session.redirectedTo).toBeNull();
    expect(demo.oauthStates(demoOwner.id)).toBe(0);

    // a Google connection a demo client could only get by hand: due, connected, and still never polled
    ok(await admin.from("connections").insert({ client_id: c, provider: "google", status: "connected", next_poll_at: new Date(Date.now() - 1_000).toISOString() }).select("id"), "connect by hand");
    const run = vi.fn(async () => ({ cursor: "x" }));
    const spec: PollSpec = { provider: "google", everyMs: 60_000, run };
    POLLS.push(spec);
    try {
      await tick();
    } finally {
      POLLS.splice(POLLS.indexOf(spec), 1);
    }
    expect(run).not.toHaveBeenCalled();
    expect(ok(await admin.from("connections").select("poll_cursor, poll_locked_until").eq("client_id", c).single(), "read it")).toEqual({ poll_cursor: null, poll_locked_until: null });
  } finally {
    await demo.cleanup();
  }
});
