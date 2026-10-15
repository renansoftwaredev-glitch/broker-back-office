import { expect, test } from "vitest";
import { config } from "@/proxy";

// Approximates how Next applies the matcher: the pattern must match the whole path.
const matcher = new RegExp(`^${config.matcher[0]}$`);
const gated = (path: string) => matcher.test(path);

test.each([
  "/",
  "/clients",
  "/clients/1/contacts/import",
  "/clients/xpng", // not a file extension: no dot
  "/clientspng",
  "/api/workers",
  "/api/other",
  "/api/vaults",
  "/api/vault/other",
  "/api/vault/disposer",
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
  "/c-x",
  "/ix",
  "/invoices",
  "/estimates", // only /e/ itself skips the proxy (Task 36)
  "/ex",
  "/payx", // only /pay/ itself skips the proxy (Task 41)
  "/payments",
  "/settings",
  "/api/engines",
  "/api/hooksx",
  "/users",
  "/reports",
  "/rx",
  "/api/errorsx",
  "/manifest.webmanifestx",
  "/clients/manifest.webmanifest.json",
  "/api/errors/x",
  "/api/oauth/google/callback", // the OAuth callback needs the member's session: the state is bound to it (Task 20)
])("%s goes through the proxy", (path) => {
  expect(gated(path)).toBe(true);
});

test.each([
  "/api/errors", // browser error reports (Task 89): also from the public link pages, which have no session
  "/api/worker",
  "/api/worker/run",
  "/api/vault/dispose", // the disposal job's endpoint: pg_cron calls it with the worker secret
  "/login",
  "/mfa",
  "/mfa/enroll",
  "/auth/confirm",
  "/_next/static/x.js",
  "/_next/image",
  "/favicon.ico",
  "/manifest.webmanifest", // the install manifest (Task 90): fetched without cookies
  "/logo.png",
  "/images/hero.webp",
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
  "/pay/tok", // the customer's pay page: the signed token is the only check, and it asks for the hosted page at click time (Task 41)
  "/pay",
  "/api/engine", // the engine tick: pg_cron calls it with the worker secret
  "/api/hooks/in/abcdefghijklmnopqrstuvwx", // webhooks in: each checks its own signature or secret
  "/api/hooks/twilio/status",
  "/u/tok", // unsubscribe and review links: the signed token is the only check
  "/r/tok",
  "/c/tok", // a connect invite link, its start and the providers' callbacks: the token or the invite's state is the only check (Task 69)
  "/c/tok/start",
  "/c/callback/google",
  "/c/callback/stripe",
])("%s skips the proxy", (path) => {
  expect(gated(path)).toBe(false);
});
