// The Google connection (engine Task 20): the sign-in address, the code exchange, the access token for one tick, and the card's words.
// No test reaches Google: fetch is replaced in every test that would call it, and the addresses are checked before anything is answered.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
// the panel also renders the Twilio card's controls for owners and admins (Task 27), which read the router outside an app router here
vi.mock("next/navigation", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/navigation")>()), useRouter: () => ({ refresh() {} }) }));

import { ConnectionsPanel } from "@/components/connections-panel";
import { REASON_TEXT } from "@/lib/automation/describe";
import { classify, ProviderError } from "@/lib/automation/errors";
import { exchangeGoogleCode, googleAccessToken, googleAuthUrl, googleConfigured, parseStateParam, stateParam } from "@/lib/connectors/google/oauth";
import { GOOGLE_SCOPES, googleReturnNotice } from "@/lib/connectors/google/spec";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const CLIENT_ID = "unit-client-id.apps.googleusercontent.example";
const CLIENT_SECRET = "unit-client-secret-do-not-log";
const REFRESH = "1//unit-refresh-token-do-not-log";
const STATE = "A".repeat(20) + "_-" + "b".repeat(21); // 43 base64url characters, as oauth_state_create makes them

type Sent = { url: string; body: URLSearchParams };
let sent: Sent[] = [];

// Google's token endpoint as the test wants it to answer; every request is recorded with its form body.
function tokenEndpoint(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url: String(url), body: new URLSearchParams(String(init.body)) });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }),
  );
}

// A client's database as the engine hands it to a step: its Google connection row and the secret Vault keeps for it.
function clientDb(connection: { status: string; vault_secret_name: string | null } | null, secret: string | null = REFRESH) {
  const reads: unknown[] = [];
  const db = {
    select: (table: string, columns: string) => ({
      eq: (column: string, value: unknown) => ({
        maybeSingle: async () => {
          reads.push([table, columns, column, value]);
          return { data: connection, error: null };
        },
      }),
    }),
    rpc: async (name: string, args: unknown) => {
      reads.push([name, args]);
      return { data: secret, error: null };
    },
  };
  return { db: db as unknown as ScopedDb, reads };
}
const connected = { status: "connected", vault_secret_name: "conn_google_7" };

beforeEach(() => {
  sent = [];
  vi.stubEnv("APP_URL", "https://app.example.test/");
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  vi.stubEnv("GOOGLE_BASE_URL", "");
  // a test that forgets to answer for Google fails here, never on the network
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("no network in unit tests"))));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("the auth URL asks for offline access, consent, the chosen scopes (with openid email, EN96) and the state", () => {
  const url = new URL(googleAuthUrl(STATE, [GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.calendar]));
  expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    client_id: CLIENT_ID,
    redirect_uri: "https://app.example.test/api/oauth/google/callback", // appUrl, EF14
    response_type: "code",
    // EN96 (Task 21): openid email, so the token answer names the Google account (gmail.send cannot read it later)
    scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/calendar.events openid email",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: STATE,
  });
  // spaces between scopes are written %20 (Google's own examples), and the secret never goes into an address
  expect(url.search).toContain("gmail.send%20https");
  expect(url.toString()).not.toContain(CLIENT_SECRET);
});

test("the scopes are Google's own addresses for sending mail, calendar events, the Business Profile and busy times (Task R5b-1)", () => {
  expect(GOOGLE_SCOPES).toEqual({
    gmail: "https://www.googleapis.com/auth/gmail.send",
    calendar: "https://www.googleapis.com/auth/calendar.events",
    gbp: "https://www.googleapis.com/auth/business.manage",
    busy: "https://www.googleapis.com/auth/calendar.events.freebusy",
  });
});

test("an invalid_grant answer becomes GOOGLE_AUTH_REVOKED (auth) and the error holds no token", async () => {
  tokenEndpoint(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
  const { db, reads } = clientDb(connected);
  const error = (await googleAccessToken(db).catch((e: unknown) => e)) as ProviderError;
  expect(error).toBeInstanceOf(ProviderError);
  expect([error.code, error.status, error.reached]).toEqual(["GOOGLE_AUTH_REVOKED", 401, false]);
  expect(classify(error, "at_most_once")).toBe("auth"); // the run holds with CONNECTION_INVALID until Google is connected again
  // the refresh token was read from Vault by the connection's own secret name, and sent to Google's token endpoint only
  expect(reads).toEqual([["connections", "status, vault_secret_name", "provider", "google"], ["connection_secret_read", { p_name: "conn_google_7" }]]);
  expect(sent.map((s) => s.url)).toEqual(["https://oauth2.googleapis.com/token"]);
  expect(Object.fromEntries(sent[0]!.body)).toEqual({ grant_type: "refresh_token", refresh_token: REFRESH, client_id: CLIENT_ID, client_secret: CLIENT_SECRET });
  const everything = JSON.stringify({ ...error, message: error.message, stack: error.stack, name: error.name });
  for (const secret of [REFRESH, CLIENT_SECRET, "expired or revoked"]) expect(everything).not.toContain(secret);
});

test("an access token is asked for once per tick's database handle and kept in memory only", async () => {
  tokenEndpoint(200, { access_token: "ya29.first", expires_in: 3599, scope: GOOGLE_SCOPES.gmail, token_type: "Bearer" });
  const tick = clientDb(connected);
  expect(await googleAccessToken(tick.db)).toBe("ya29.first");
  expect(await googleAccessToken(tick.db)).toBe("ya29.first");
  expect(sent).toHaveLength(1);
  // the next tick has a handle of its own: it asks again (nothing is kept between ticks)
  expect(await googleAccessToken(clientDb(connected).db)).toBe("ya29.first");
  expect(sent).toHaveLength(2);
});

test("a failed exchange is not kept: the next step asks again", async () => {
  tokenEndpoint(503, { error: "temporarily_unavailable" });
  const tick = clientDb(connected);
  await expect(googleAccessToken(tick.db)).rejects.toMatchObject({ code: "GOOGLE_HTTP_503" });
  tokenEndpoint(200, { access_token: "ya29.second", expires_in: 3599, scope: GOOGLE_SCOPES.gmail, token_type: "Bearer" });
  expect(await googleAccessToken(tick.db)).toBe("ya29.second");
});

test("a token endpoint failure during a step is never 'reached': nothing of the step was sent, so it waits on the ladder", async () => {
  tokenEndpoint(500, { error: "internal_failure" });
  const error = (await googleAccessToken(clientDb(connected).db).catch((e: unknown) => e)) as ProviderError;
  expect([error.code, error.reached, classify(error, "at_most_once")]).toEqual(["GOOGLE_HTTP_500", false, "transient"]);
});

test("a Workspace admin's block (admin_policy_enforced) is GOOGLE_ADMIN_BLOCKED (auth), in words, never GOOGLE_HTTP_400", async () => {
  tokenEndpoint(400, { error: "admin_policy_enforced", error_description: "Access blocked by the admin." });
  const error = (await googleAccessToken(clientDb(connected).db).catch((e: unknown) => e)) as ProviderError;
  expect([error.code, error.status, error.reached, classify(error, "at_most_once")]).toEqual(["GOOGLE_ADMIN_BLOCKED", 403, false, "auth"]);
  expect(REASON_TEXT.GOOGLE_ADMIN_BLOCKED).toBe("the client's Google Workspace admin blocked this app");
  // at the connect step too: the owner is told why, and nothing is saved
  tokenEndpoint(400, { error: "admin_policy_enforced" });
  await expect(exchangeGoogleCode("4/code", "https://app.example.test/api/oauth/google/callback")).rejects.toMatchObject({ code: "GOOGLE_ADMIN_BLOCKED" });
});

test("invalid_client is the app's own setup, not the client's connection: it waits on the ladder and marks nothing", async () => {
  tokenEndpoint(401, { error: "invalid_client", error_description: "The OAuth client was not found." });
  const error = (await googleAccessToken(clientDb(connected).db).catch((e: unknown) => e)) as ProviderError;
  expect([error.code, error.status, classify(error, "at_most_once")]).toEqual(["GOOGLE_CLIENT_INVALID", null, "transient"]);
});

test.each([
  ["no Google connection", null, REFRESH],
  ["a connection Google stopped", { status: "invalid", vault_secret_name: "conn_google_7" }, REFRESH],
  ["a connection with no secret name", { status: "connected", vault_secret_name: null }, REFRESH],
  ["a secret missing from Vault", connected, null],
])("%s is GOOGLE_NOT_CONNECTED (auth), and nothing is sent to Google", async (_what, connection, secret) => {
  const error = (await googleAccessToken(clientDb(connection, secret).db).catch((e: unknown) => e)) as ProviderError;
  expect([error.code, error.status, classify(error, "at_most_once")]).toEqual(["GOOGLE_NOT_CONNECTED", 401, "auth"]);
  expect(sent).toEqual([]);
});

describe("exchangeGoogleCode", () => {
  // An ID token as Google's token endpoint returns it with openid email: header.claims.signature, base64url.
  const idToken = (claims: Record<string, unknown>) =>
    ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "c2lnbmF0dXJl"].join(".");

  test("returns the account's verified address from the ID token (EN96), and nothing for an unverified one", async () => {
    for (const [claims, email] of [
      [{ email: "owner@client.example.test", email_verified: true, sub: "1" }, "owner@client.example.test"],
      [{ email: "owner@client.example.test", email_verified: false }, null],
      [{ email: "not an address", email_verified: true }, null],
      [{ sub: "1" }, null],
    ] as const) {
      tokenEndpoint(200, { access_token: "ya29.x", refresh_token: REFRESH, scope: GOOGLE_SCOPES.gmail, id_token: idToken(claims), token_type: "Bearer" });
      expect((await exchangeGoogleCode("4/code", "https://app.example.test/api/oauth/google/callback")).email).toBe(email);
    }
    tokenEndpoint(200, { access_token: "ya29.x", refresh_token: REFRESH, scope: GOOGLE_SCOPES.gmail, id_token: "not-a-token", token_type: "Bearer" });
    expect((await exchangeGoogleCode("4/code", "https://app.example.test/api/oauth/google/callback")).email).toBeNull();
  });

  test("posts Google's form and returns the refresh token and the scopes granted", async () => {
    tokenEndpoint(200, {
      access_token: "ya29.x",
      expires_in: 3599,
      refresh_token: REFRESH,
      scope: `${GOOGLE_SCOPES.calendar} ${GOOGLE_SCOPES.gmail}`,
      token_type: "Bearer",
    });
    expect(await exchangeGoogleCode("4/code-from-google", "https://app.example.test/api/oauth/google/callback")).toEqual({
      refreshToken: REFRESH,
      accessToken: "ya29.x", // Task R6c-2: used once at once (an outreach mailbox's first read), never kept
      scopes: [GOOGLE_SCOPES.calendar, GOOGLE_SCOPES.gmail],
      email: null, // no ID token in this answer
    });
    expect(sent.map((s) => s.url)).toEqual(["https://oauth2.googleapis.com/token"]);
    expect(Object.fromEntries(sent[0]!.body)).toEqual({
      grant_type: "authorization_code",
      code: "4/code-from-google",
      redirect_uri: "https://app.example.test/api/oauth/google/callback",
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
    });
  });

  // Task R6c-2 (the tenancy decision): an outreach mailbox goes through the outreach workspace's own Internal app, never the main app's client
  test("the outreach app: its own client id and secret, at the same endpoints; not set up without both", async () => {
    vi.stubEnv("OUTREACH_GOOGLE_CLIENT_ID", "unit-outreach-client");
    vi.stubEnv("OUTREACH_GOOGLE_CLIENT_SECRET", "unit-outreach-secret");
    expect(googleConfigured("outreach")).toBe(true);
    expect(new URL(googleAuthUrl(STATE, [GOOGLE_SCOPES.gmail], "https://app.example.test/api/oauth/google/callback", "outreach")).searchParams.get("client_id")).toBe("unit-outreach-client");
    tokenEndpoint(200, { access_token: "ya29.o", refresh_token: REFRESH, scope: GOOGLE_SCOPES.gmail, token_type: "Bearer" });
    await exchangeGoogleCode("4/code", "https://app.example.test/api/oauth/google/callback", "outreach");
    expect(Object.fromEntries(sent[0]!.body)).toMatchObject({ client_id: "unit-outreach-client", client_secret: "unit-outreach-secret" });
    vi.stubEnv("OUTREACH_GOOGLE_CLIENT_SECRET", " ");
    expect(googleConfigured("outreach")).toBe(false);
    expect(googleConfigured()).toBe(true); // the main app's own client is untouched
    expect(() => googleAuthUrl(STATE, [GOOGLE_SCOPES.gmail], "https://app.example.test/api/oauth/google/callback", "outreach")).toThrow(ProviderError);
  });

  test("a token answer with no refresh token is GOOGLE_NO_REFRESH_TOKEN and gives nothing back (EN87)", async () => {
    tokenEndpoint(200, { access_token: "ya29.x", expires_in: 3599, scope: GOOGLE_SCOPES.gmail, token_type: "Bearer" });
    const error = (await exchangeGoogleCode("4/code", "https://app.example.test/api/oauth/google/callback").catch((e: unknown) => e)) as ProviderError;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.code).toBe("GOOGLE_NO_REFRESH_TOKEN");
    expect(JSON.stringify({ ...error, message: error.message })).not.toContain("ya29.x");
  });

  test("a code Google refuses is GOOGLE_CODE_INVALID", async () => {
    tokenEndpoint(400, { error: "invalid_grant", error_description: "Bad Request" });
    await expect(exchangeGoogleCode("4/used", "https://app.example.test/api/oauth/google/callback")).rejects.toMatchObject({ code: "GOOGLE_CODE_INVALID" });
  });

  test("an answer that is not Google's token answer is refused", async () => {
    tokenEndpoint(200, { hello: "world" });
    await expect(exchangeGoogleCode("4/code", "https://app.example.test/api/oauth/google/callback")).rejects.toMatchObject({ code: "GOOGLE_ANSWER_INVALID" });
  });
});

test("the client id and secret are read when called, never at load; with either missing nothing is sent (EN88)", async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  expect(googleConfigured()).toBe(false);
  expect(() => googleAuthUrl(STATE, [GOOGLE_SCOPES.gmail])).toThrow(expect.objectContaining({ code: "GOOGLE_NOT_SET_UP" }));
  await expect(exchangeGoogleCode("4/code", "https://app.example.test/api/oauth/google/callback")).rejects.toMatchObject({ code: "GOOGLE_NOT_SET_UP" });
  vi.stubEnv("GOOGLE_CLIENT_ID", "later-id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "  ");
  expect(googleConfigured()).toBe(false);
  await expect(googleAccessToken(clientDb(connected).db)).rejects.toMatchObject({ code: "GOOGLE_NOT_SET_UP" });
  expect(sent).toEqual([]);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "later-secret");
  expect(googleConfigured()).toBe(true);
  expect(new URL(googleAuthUrl(STATE, [GOOGLE_SCOPES.gmail])).searchParams.get("client_id")).toBe("later-id");
});

test("with no APP_URL the sign-in address is not made (EF14)", () => {
  vi.stubEnv("APP_URL", "");
  expect(() => googleAuthUrl(STATE, [GOOGLE_SCOPES.gmail])).toThrow("APP_URL_MISSING");
});

test("every Google address comes from GOOGLE_BASE_URL when it is set, read when called, with Google's own paths", async () => {
  vi.stubEnv("GOOGLE_BASE_URL", "http://127.0.0.1:4698/");
  expect(googleAuthUrl(STATE, [GOOGLE_SCOPES.gmail])).toMatch(/^http:\/\/127\.0\.0\.1:4698\/o\/oauth2\/v2\/auth\?/);
  tokenEndpoint(200, { access_token: "ya29.mock", expires_in: 3599, scope: GOOGLE_SCOPES.gmail, token_type: "Bearer" });
  await googleAccessToken(clientDb(connected).db);
  expect(sent.map((s) => s.url)).toEqual(["http://127.0.0.1:4698/token"]);
});

test("the state Google carries back names the client, so a refused one still returns the owner to that client's page", () => {
  expect(stateParam(42, STATE)).toBe(`42.${STATE}`);
  expect(parseStateParam(`42.${STATE}`)).toEqual({ clientHint: 42, state: STATE });
  for (const bad of [null, "", STATE, `x.${STATE}`, `42.${STATE}x`, `42.${STATE.slice(1)}`, `42.${STATE}&code=1`]) {
    expect(parseStateParam(bad)).toEqual({ clientHint: null, state: null });
  }
});

test("the page says plainly how a Google sign-in ended, and nothing for anything else", () => {
  expect(googleReturnNotice({ connected: "google" })).toEqual({ kind: "status", text: "Google connected." });
  for (const error of ["state", "denied", "no_refresh_token", "scopes", "admin", "google"]) {
    const notice = googleReturnNotice({ error });
    expect(notice?.kind, error).toBe("alert");
    expect(notice?.text, error).toMatch(/nothing was saved/i);
    expect(notice?.text, error).toMatch(/Connect Google/);
    expect(notice?.text, error).not.toMatch(/[A-Z_]{3,}/); // no codes
  }
  expect(googleReturnNotice({ error: "no_refresh_token" })?.text).toMatch(/again/);
  expect(googleReturnNotice({})).toBeNull();
  expect(googleReturnNotice({ error: "<script>" })).toBeNull();
  expect(googleReturnNotice({ connected: "stripe" })).toBeNull();
  expect(googleReturnNotice({ error: ["state", "denied"] })).toBeNull();
});

describe("the Google card", () => {
  const panel = (connections: { provider: string; status: string; last_error_code: string | null; scopes: string[] }[], admin = true) =>
    renderToStaticMarkup(ConnectionsPanel({ facts: { connections, endpoints: [] }, clientId: 7, admin }));
  // the Google card's own <li>: the HTML from its heading to the end of that item
  const card = (html: string) => {
    const start = html.search(/<h3[^>]*>Google<\/h3>/);
    return start < 0 ? "" : html.slice(start, html.indexOf("</li>", start));
  };

  test("says what Google will be used for, only what works today, that Google does not charge, and offers Connect Google to owners and admins", () => {
    const html = card(panel([]));
    expect(html).toContain("Not connected");
    // M1 ruling: the card says only what works: Gmail sending (Task 21) with Google's limits and where bounces go; Calendar later, no date
    // Task 98-4e: the row says the first sentence; the rest opens under it
    expect(html).toContain("Sends workflow emails from the client&#x27;s own Gmail.</p>");
    expect(html).toContain("Google lets a personal Gmail account send 500 emails a day and a Google Workspace user 2,000, counted together with their own email. An email that bounces comes back to that inbox, not to this app. Bookings in the client&#x27;s Google Calendar come in as appointments within about 5 minutes when a guest is one of the client&#x27;s contacts; other events stay private. Events a workflow adds to the calendar send the guest no Google invite.");
    expect(html).toContain("Google does not charge for this.");
    // Task R5b-4: bookings made in the app go to Google Calendar, with nothing of the contact but the first name
    expect(html).toContain("Bookings made in the app are added to the connected Google Calendar, with only the contact&#x27;s first name.");
    expect(html).toMatch(/<form[^>]*method="post"/);
    expect(html).toMatch(/<button[^>]*>Connect Google<\/button>/);
    expect(card(panel([], false))).not.toMatch(/<button[^>]*>(?!Details<)/); // staff read the card only
  });

  test("lists what Google allowed once connected", () => {
    const html = card(panel([{ provider: "google", status: "connected", last_error_code: null, scopes: [GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.calendar] }]));
    expect(html).toContain("Connected");
    expect(html).toContain("Allowed: send email from Gmail, add events to Google Calendar.");
    expect(html).toMatch(/<button[^>]*>Connect Google again<\/button>/);
  });

  test("a connection Google stopped reads plainly, never as a code", () => {
    const html = card(panel([{ provider: "google", status: "invalid", last_error_code: "GOOGLE_AUTH_REVOKED", scopes: [GOOGLE_SCOPES.gmail] }]));
    expect(html).toContain("Google stopped this connection. Connect again.");
    expect(html).not.toContain("GOOGLE_AUTH_REVOKED");
    expect(card(panel([{ provider: "google", status: "invalid", last_error_code: "GOOGLE_HTTP_403", scopes: [] }]))).toContain("Needs reconnecting");
    expect(card(panel([{ provider: "google", status: "invalid", last_error_code: "GOOGLE_ADMIN_BLOCKED", scopes: [] }]))).toContain(
      "The client&#x27;s Google Workspace admin blocked this app. Ask them to allow it, then connect again.",
    );
  });
});
