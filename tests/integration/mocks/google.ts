// A stand-in for Google's sign-in page and token endpoint (engine Task 20), so that no request goes to Google. The app reads
// GOOGLE_BASE_URL at call time and puts Google's own paths after it (src/lib/connectors/google/oauth.ts), so this one server answers both
// hosts: accounts.google.com's sign-in page and oauth2.googleapis.com's token endpoint. Paths and bodies are Google's, as documented on
// https://developers.google.com/identity/protocols/oauth2/web-server (read 2026-10-12); anything else is 404, so a wrong path fails a test:
//   GET  /o/oauth2/v2/auth   the sign-in and consent page. `consent: "allow"` answers at once with Google's redirect back to redirect_uri
//                            (?code=…&state=…&scope=…), as if the person clicked Allow; "deny" with ?error=access_denied&state=…;
//                            "page" shows a page with Google's own two buttons, Allow and Cancel (the e2e specs click them).
//   POST /token              grant_type=authorization_code (a code is used once, for the redirect_uri it was given to) and
//                            grant_type=refresh_token (a revoked token answers 400 invalid_grant, as Google does).
//   POST /revoke             token=<a refresh token>: revoked (Disconnect, Task 26); an unknown one answers 400 invalid_token.
// Integration tests: startGoogleMock() listens on port 0 and points GOOGLE_BASE_URL at itself. E2E: the spec passes the port that
// playwright.config.ts gave the app (GOOGLE_MOCK_PORT), and the app was started with GOOGLE_BASE_URL already set.
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type GoogleMock = {
  url: string;
  /** Every sign-in page request's query, in order. */
  authorizations: Record<string, string>[];
  /** Every token request's form body, in order (the client secret replaced by "<secret>" once it was checked). */
  tokenRequests: Record<string, string>[];
  /** Every token POST /revoke was asked to revoke, in order (Task 26). */
  revocations: string[];
  /** The refresh tokens handed out, oldest first. */
  refreshTokens: string[];
  /** The access tokens handed out, oldest first. */
  accessTokens: string[];
  /** The signed-in Google account's address: the ID token of a code exchange that asked for openid email carries it (EN96). */
  accountEmail: string;
  /** What the person does on the sign-in page. */
  consent: "allow" | "deny" | "page";
  /** The scopes the person leaves ticked; null: all that were asked for. */
  grant: string[] | null;
  /** Answer a code exchange without a refresh_token (EN87: Google does not promise one). */
  omitRefreshToken: boolean;
  /** Google's own error codes for the next token requests, in order (Task R6c-2 fix round 1: "admin_policy_enforced", a Workspace admin's block). */
  tokenErrorNext: string[];
  /** Google stops a refresh token (the person revoked access, or a Testing app's 7 days ran out). */
  revoke(refreshToken: string): void;
  /** Whether a refresh token was revoked (by revoke() or POST /revoke). */
  revoked(refreshToken: string): boolean;
  /** The next sign-in is by a Google account that never allowed this app anything (include_granted_scopes adds nothing). */
  newAccount(): void;
  /** Task R5c-3: the Google account a refresh or access token was given for (accountEmail at its code's exchange). */
  accountOf(token: string): string | undefined;
  close(): Promise<void>;
};

// `route`: another Google API on this same host (Gmail, mocks/gmail.ts): true when it answered the request.
type Options = { port?: number; clientId: string; clientSecret: string; route?: (request: IncomingMessage, response: ServerResponse, path: string) => Promise<boolean> };

const token = (prefix: string) => `${prefix}${randomBytes(24).toString("base64url")}`;

async function readForm(request: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function startGoogleMock({ port = 0, clientId, clientSecret, route }: Options): Promise<GoogleMock> {
  const codes = new Map<string, { redirectUri: string; scopes: string[] }>();
  const refreshes = new Map<string, { scopes: string[]; revoked: boolean }>();
  const granted = new Set<string>(); // what the signed-in Google account allowed this app so far (include_granted_scopes)
  const accounts = new Map<string, string>(); // Task R5c-3: each token's account

  const mock: GoogleMock = {
    url: "",
    authorizations: [],
    tokenRequests: [],
    revocations: [],
    refreshTokens: [],
    accessTokens: [],
    accountEmail: "owner@client.example.test",
    consent: "allow",
    grant: null,
    omitRefreshToken: false,
    tokenErrorNext: [],
    revoke(refreshToken) {
      const known = refreshes.get(refreshToken);
      if (known) known.revoked = true;
    },
    revoked: (refreshToken) => refreshes.get(refreshToken)?.revoked === true,
    newAccount() {
      granted.clear();
    },
    accountOf: (token) => accounts.get(token),
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };

  const server: Server = createServer(async (request, response) => {
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      response.end(JSON.stringify(body));
    };
    try {
      const url = new URL(request.url ?? "/", "http://mock.invalid");
      if (route && (await route(request, response, url.pathname))) return;
      if (request.method === "GET" && url.pathname === "/o/oauth2/v2/auth") {
        const query = Object.fromEntries(url.searchParams);
        mock.authorizations.push(query);
        // Google's own checks before it shows anything: the client, an absolute redirect address, a code flow, at least one scope
        if (query.client_id !== clientId) return json(401, { error: "invalid_client" });
        if (!query.redirect_uri || !URL.canParse(query.redirect_uri) || query.response_type !== "code" || !query.scope) {
          return json(400, { error: "invalid_request" });
        }
        const asked = query.scope.split(" ").filter(Boolean);
        const back = new URL(query.redirect_uri);
        if (query.state !== undefined) back.searchParams.set("state", query.state);
        const denied = new URL(back);
        denied.searchParams.set("error", "access_denied");
        const allowed = mock.grant ?? asked;
        for (const scope of allowed) granted.add(scope);
        const scopes = query.include_granted_scopes === "true" ? [...granted] : allowed;
        const code = token("4/");
        codes.set(code, { redirectUri: query.redirect_uri, scopes });
        const allow = new URL(back);
        allow.searchParams.set("code", code);
        allow.searchParams.set("scope", scopes.join(" "));
        if (mock.consent === "page") {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          response.end(`<!doctype html><html lang="en"><head><title>Sign in - Google Accounts</title></head><body><main>
<h1>Trifecta CRM wants access to your Google Account</h1>
<p>${asked.map(escape).join("<br>")}</p>
<a href="${escape(denied.toString())}" role="button">Cancel</a> <a href="${escape(allow.toString())}" role="button">Allow</a>
</main></body></html>`);
          return;
        }
        response.writeHead(302, { location: (mock.consent === "deny" ? denied : allow).toString() });
        response.end();
        return;
      }
      if (request.method === "POST" && url.pathname === "/revoke") {
        const form = await readForm(request);
        mock.revocations.push(form.token ?? "");
        const known = refreshes.get(form.token ?? "");
        if (!known) return json(400, { error: "invalid_token" });
        known.revoked = true;
        return json(200, {});
      }
      if (request.method === "POST" && url.pathname === "/token") {
        if (!/^application\/x-www-form-urlencoded/.test(request.headers["content-type"] ?? "")) return json(400, { error: "invalid_request" });
        const form = await readForm(request);
        const clientOk = form.client_id === clientId && form.client_secret === clientSecret;
        mock.tokenRequests.push({ ...form, ...(form.client_secret === undefined ? {} : { client_secret: clientOk ? "<secret>" : "<wrong>" }) });
        if (!clientOk) return json(401, { error: "invalid_client", error_description: "Unauthorized" });
        const refusal = mock.tokenErrorNext.shift();
        if (refusal) return json(400, { error: refusal });
        const access = token("ya29.");
        if (form.grant_type === "authorization_code") {
          const issued = form.code === undefined ? undefined : codes.get(form.code);
          if (!issued || issued.redirectUri !== form.redirect_uri) return json(400, { error: "invalid_grant", error_description: "Bad Request" });
          codes.delete(form.code!);
          mock.accessTokens.push(access);
          accounts.set(access, mock.accountEmail);
          const answer: Record<string, unknown> = { access_token: access, expires_in: 3599, scope: issued.scopes.join(" "), token_type: "Bearer" };
          // OpenID Connect: with openid and email asked for, Google adds an ID token whose claims name the account (unsigned here)
          if (issued.scopes.includes("openid") && issued.scopes.includes("email")) {
            const claims = { iss: "https://accounts.google.com", sub: "1000", email: mock.accountEmail, email_verified: true, aud: clientId };
            answer.id_token = ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "c2lnbmF0dXJl"].join(".");
          }
          if (!mock.omitRefreshToken) {
            const refresh = token("1//");
            refreshes.set(refresh, { scopes: issued.scopes, revoked: false });
            mock.refreshTokens.push(refresh);
            accounts.set(refresh, mock.accountEmail);
            answer.refresh_token = refresh;
          }
          return json(200, answer);
        }
        if (form.grant_type === "refresh_token") {
          const known = form.refresh_token === undefined ? undefined : refreshes.get(form.refresh_token);
          if (!known || known.revoked) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
          mock.accessTokens.push(access);
          const account = accounts.get(form.refresh_token!);
          if (account) accounts.set(access, account);
          return json(200, { access_token: access, expires_in: 3599, scope: known.scopes.join(" "), token_type: "Bearer" });
        }
        return json(400, { error: "unsupported_grant_type" });
      }
      json(404, { error: "not_found" });
    } catch {
      json(500, { error: "mock_failed" });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // an integration test's mock (port 0) points the app's Google calls at itself until it is closed
  if (port === 0) {
    const before = process.env.GOOGLE_BASE_URL;
    process.env.GOOGLE_BASE_URL = mock.url;
    const close = mock.close;
    mock.close = async () => {
      if (before === undefined) delete process.env.GOOGLE_BASE_URL;
      else process.env.GOOGLE_BASE_URL = before;
      await close();
    };
  }
  return mock;
}
