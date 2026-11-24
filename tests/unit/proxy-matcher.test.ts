import { readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { config, NO_SESSION } from "@/proxy";

// Approximates how Next applies the matcher: the pattern must match the whole path. Task QF-4 (QA-2 SL1): the proxy runs on every page now,
// so each gets its own script nonce; the session check runs on all but the NO_SESSION pages (the sign-in pages and the public links).
const matcher = new RegExp(`^${config.matcher[0]}$`);
const proxied = (path: string) => matcher.test(path);
const gated = (path: string) => proxied(path) && !NO_SESSION.test(path);

test.each([
  "/",
  "/clients",
  "/clients/1/contacts/import",
  "/clients/1/conversations/export", // Export conversation (CSV), Task R4a-3: a POST that needs the member's session
  "/clients/xpng", // not a file extension: no dot
  "/clientspng",
  "/loginx",
  "/mfas",
  "/auth/confirmed",
  "/set-password", // gets the session check (the proxy skips only the aal2 step there)
  "/packs",
  "/pipelines",
  "/px",
  "/p-x",
  "/dx",
  "/docs",
  "/d-x",
  "/sx",
  "/cx", // only /c/ itself skips the proxy (Task 69)
  "/bx", // only /b/ itself skips the proxy (Task R5b-2)
  "/applyx", // only /apply/ itself skips the proxy (Task F1-2a)
  "/applications",
  "/billing",
  "/c-x",
  "/ix",
  "/invoices",
  "/estimates", // only /e/ itself skips the proxy (Task 36)
  "/ex",
  "/payx", // only /pay/ itself skips the proxy (Task 41)
  "/payments",
  "/settings",
  "/users",
  "/reports",
  "/rx",
  "/manifest.webmanifestx",
  "/clients/manifest.webmanifest.json",
  "/apix",
  "/api", // bare /api: no route answers it (a catch-all needs a segment), so it stays gated: 307 to /login with no session (92-13 N5)
  "/api/shell", // the app shell's reads: a member's session (Task 96)
  "/api/oauth/google/callback", // the OAuth callback needs the member's session: the state is bound to it (Task 20)
  "/api/oauth/stripe/callback",
  // SEC-1: an app address that ends in an image file's name is still an app address (it used to skip the session check)
  "/clients/1/contacts/5.png",
  "/clients/1/invoices/2.jpg",
  "/clients/1/x.svg",
  "/images/hero.webp",
  "/hq/a.gif",
  "/clients/1/documents/3/signed.jpeg",
])("%s goes through the proxy", (path) => {
  expect(gated(path)).toBe(true);
});

test.each([
  "/api/errors", // browser error reports (Task 89): also from the public link pages, which have no session
  "/api/worker",
  "/api/worker/run",
  "/api/vault/dispose", // the disposal job's endpoint: pg_cron calls it with the worker secret
  "/_next/static/x.js",
  "/_next/image",
  "/favicon.ico",
  "/manifest.webmanifest", // the install manifest (Task 90): fetched without cookies
  // QF-4 fix round 1 (Minor 1): only the real static files skip the proxy now: the brand images, the app's icons
  "/brand/logo-horizontal-dark.png",
  "/brand/favicon.ico",
  "/apple-icon.png",
  "/api/engine", // the engine tick: pg_cron calls it with the worker secret
  "/api/audit-worker", // the audit worker: pg_cron calls it with the worker secret (Audit Task 7)
  "/api/outreach-worker", // the outreach worker: pg_cron calls it with the worker secret (Task R6a-2)
  "/api/statement-worker", // the statement worker: pg_cron calls it with the worker secret (Task F1-3b)
  "/api/hooks/in/abcdefghijklmnopqrstuvwx", // webhooks in: each checks its own signature or secret
  "/api/hooks/twilio/status",
  "/api/hooks/twilio/voice/out",
  "/api/hooks/twilio/transcript",
  // an /api address with no route (Task 92-13, C137): the catch-all answers 404 JSON, never a redirect to /login
  "/api/nope",
  "/api/hooks/stripe-old-path-that-does-not-exist",
  "/api/workers",
  "/api/engines",
  "/api/hooksx",
  "/api/errorsx",
  "/api/errors/x",
  "/api/vault/other",
  "/api/shellx",
  "/api/shell/x",
  "/api/oauth/other",
  "/api/oauth/google/callbackx",
])("%s skips the proxy", (path) => {
  expect(proxied(path)).toBe(false);
});

// Task QF-4: the sign-in pages and the public links pass the proxy for their nonce, but it never checks or refreshes a session there
test.each([
  "/login",
  "/mfa",
  "/mfa/enroll",
  "/auth/confirm",
  "/p/abc", // a proposal link and its view action run as anon, with no session
  "/p",
  "/d/tok", // a document link and its routes run with no session (the service role, through the token)
  "/d/tok/files",
  "/d/tok/files/12",
  "/d",
  "/s/tok", // a signer link and its routes run with no session (the service role, through the token; Task 84a)
  "/s/tok/sign",
  "/s",
  "/i/tok", // the customer's invoice and its view action run with no session (the service role, through the token; Task 34a)
  "/i",
  "/e/tok", // the customer's estimate and its answer route run with no session (the service role, through the token; Task 36)
  "/e/tok/answer",
  "/e",
  "/u/tok", // unsubscribe and review links: the signed token is the only check
  "/r/tok",
  "/c/tok", // a connect invite link, its start and the providers' callbacks: the token or the invite's state is the only check (Task 69)
  "/c/tok/start",
  "/c/callback/google",
  "/c/callback/stripe",
  "/b/northside/diagnostic-visit", // the public booking page, its posts and the confirmation link: no session (Task R5b-2)
  "/b/confirm/tok",
  "/b/northside/texts", // Task RXb-2: the receptionist's texting page for the texting campaign, by the booking slug: no session
  "/b",
  "/apply/northside", // the online application and its send route (Task F1-2a): applicants have no session; the route reaches only its definers
  "/apply/northside/send",
  "/apply",
  "/d/tok/answers", // the portal's routes (Task F1-2a), as every /d/ route
  "/d/tok/new-link",
  // QF-4 fix round 1 (Minor 1): what the matcher used to skip keeps skipping the session check, and its 404 page gets the policy
  "/pay/tok", // the customer's pay page: the signed token is the only check (Task 41); its route keeps its own policy
  "/pay",
  // SEC-1: only a file at the root of public/ (brand/ skips the proxy): an app page never ends in an image name there
  "/logo.png",
  "/file.svg",
  "/globe.svg",
])("%s gets the nonce with no session check", (path) => {
  expect(proxied(path)).toBe(true);
  expect(gated(path)).toBe(false);
});

// Every /api route and whether the proxy's session check guards it. The matcher lets only the session routes through, so a new route skips
// the proxy unless it is added there: a new route fails here until it is listed, which makes that a choice (Task 92-13, C137).
const API_ROUTES: Record<string, boolean> = {
  "/api/shell": true,
  "/api/oauth/google/callback": true,
  "/api/oauth/stripe/callback": true,
  "/api/[...rest]": false, // no route: 404 JSON
  "/api/engine": false, // pg_cron, with the worker secret
  "/api/audit-worker": false, // pg_cron, with the worker secret (Audit Task 7)
  "/api/outreach-worker": false, // pg_cron, with the worker secret (Task R6a-2)
  "/api/statement-worker": false, // pg_cron, with the worker secret (Task F1-3b)
  "/api/grants/worker": false, // pg_cron, with the worker secret (grants Task 5)
  // grant writer Phase 4 Task 22: a member's download. The route reads the export with the member's own session (row-level security, aal2)
  // and answers 404 without it; skipping the proxy, a signed-out request is that 404, never a redirect to /login
  "/api/grants/exports/[exportId]": false,
  "/api/worker": false,
  "/api/vault/dispose": false,
  "/api/errors": false, // browser error reports, also from the public link pages
  "/api/hooks/authorizenet/[hookKey]": false, // webhooks in: each checks its own signature or secret
  "/api/hooks/calendly/[hookKey]": false,
  "/api/hooks/in/[publicId]": false,
  "/api/hooks/resend/[publicId]": false,
  "/api/hooks/stripe/connect/[hookKey]": false,
  "/api/hooks/stripe/platform/[hookKey]": false,
  "/api/hooks/twilio/inbound": false,
  "/api/hooks/twilio/status": false,
  "/api/hooks/twilio/voice/[step]": false,
  "/api/hooks/twilio/voice/out": false, // a call out's TwiML (Task R4b-1): the call's random key and Twilio's signature, no session
  "/api/hooks/twilio/transcript": false, // a call's transcript is ready (Task R4b-3): Twilio's signature, no session
};

test("every /api route is listed, and only the session routes go through the proxy", () => {
  // every route file of the app, in a route group or not, as its address (groups and slots dropped); those under /api (fix round 1, M1)
  const routes = (readdirSync("src/app", { recursive: true }) as string[])
    .map((file) => file.replaceAll("\\", "/").split("/"))
    .filter((parts) => /^route\.(?:ts|tsx|js|jsx)$/.test(parts.at(-1)!))
    .map((parts) => `/${parts.slice(0, -1).filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@")).join("/")}`)
    .filter((path) => path === "/api" || path.startsWith("/api/"));
  expect(routes.sort()).toEqual(Object.keys(API_ROUTES).sort());
  for (const [route, viaProxy] of Object.entries(API_ROUTES)) expect(gated(route.replace(/\[[^\]]+\]/g, "0")), route).toBe(viaProxy);
});
