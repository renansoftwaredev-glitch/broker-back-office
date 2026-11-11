import { afterEach, expect, test, vi } from "vitest";
import { cspFor } from "@/lib/csp";

// Task QF-4 (QA-2 SL1, SL6): every page's Content-Security-Policy comes from the proxy, with a nonce made for that one request. Scripts run
// only with the nonce ('strict-dynamic' lets them load Next's chunks), never inline without it and never by eval in a production build. The
// rest is the policy of Task 92-2 (C10), per page kind, plus form-action 'self'. Twilio's hosts (Task R4b-2), exactly as its "Network
// connectivity requirements" page lists them for the Voice JavaScript SDK 2.x, on the app's own pages only.
const TWILIO_CONNECT = [
  ...["roaming", "ashburn", "umatilla", "sao-paulo", "frankfurt", "dublin", "sydney", "singapore", "tokyo"].map((edge) => `wss://voice-js.${edge}.twilio.com`),
  "https://eventgw.twilio.com",
  ...["au1", "ie1", "us1"].map((region) => `https://eventgw.${region}.twilio.com`),
  "https://sdk.twilio.com",
].join(" ");
const policy = (nonce: string, ancestors: string, { dev = false, supabase = "", objects = "'none'", calls = false, forms = "" } = {}) =>
  [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    ...(calls ? ["media-src 'self' https://sdk.twilio.com"] : []),
    `connect-src 'self'${supabase}${calls ? ` ${TWILIO_CONNECT}` : ""}`,
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    `object-src ${objects}`,
    "base-uri 'self'",
    `form-action 'self'${forms}`,
    `frame-ancestors ${ancestors}`,
  ].join("; ");

afterEach(() => vi.unstubAllEnvs());

test("the app's pages and the sign-in pages: the nonce, no inline script, forms to the app only, the dialer's hosts, never framed", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  for (const path of ["/", "/hq", "/clients/1/contacts", "/login", "/mfa", "/mfa/enroll", "/set-password", "/no-such-page", "/x.png", "/images/hero.webp"]) {
    expect(cspFor(path, "abc123=="), path).toBe(policy("abc123==", "'none'", { calls: true }));
  }
  const app = cspFor("/hq", "n1")!;
  expect(app.split("; ").find((d) => d.startsWith("script-src"))).not.toContain("'unsafe-inline'");
  expect(app).not.toContain("'unsafe-eval'"); // a production build never allows eval
});

test("the public link pages get the same nonce, without the dialer's hosts; the document link allows its PDF plugin; a calendar's page may be framed", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  // fix round 1: the unsubscribe and review links (Minor 2) and a /pay/ address that is not a pay page (its 404, Minor 1) are link pages too
  for (const path of ["/p/tok", "/s/tok", "/s/tok/sign", "/i/tok", "/e/tok", "/e/tok/answer", "/partners/abc/sign-in", "/apply/northside", "/b/t/tok", "/b/confirm/tok", "/b/northside/diagnostic-visit/extra", "/u/tok", "/r/tok", "/pay/tok/extra", "/pay"]) {
    expect(cspFor(path, "n"), path).toBe(policy("n", "'none'"));
  }
  for (const path of ["/d/tok", "/d/tok/files/12"]) expect(cspFor(path, "n"), path).toBe(policy("n", "'none'", { objects: "'self' blob:" }));
  // Task R5b-3 and R5c-1: a calendar's own booking page and a group's page, never a token page
  for (const path of ["/b/northside/diagnostic-visit", "/b/northside/g/book-with-us", "/b/tt/x", "/b/cancelled/x"]) expect(cspFor(path, "n"), path).toBe(policy("n", "*"));
  for (const path of ["/b/t/tok", "/b/cancel/tok", "/b/reschedule/tok", "/b/pay/tok", "/b/confirm/tok"]) expect(cspFor(path, "n"), path).toContain("frame-ancestors 'none'");
});

test("the signer's PDF keeps the config's own policy (framed by the signer page), so the proxy sets none there", () => {
  expect(cspFor("/s/tok/document", "n")).toBeNull();
});

// fix round 1 (Minor 1): the customer's pay page writes its own policy with its own nonce; the proxy now runs on /pay/ (so its 404 gets one) and
// must not replace it
test("the customer's pay page keeps its own policy", () => {
  expect(cspFor("/pay/abc.def", "n")).toBeNull();
});

// fix round 1 (I2, ruling EN783): the booking pay page's form calls payDeposit, which answers 303 to the Stripe Payment Link (buy.stripe.com:
// Stripe's Payment Link object) or to our own /pay/<token>; Chromium holds a form's redirect to form-action, so a tap before the page is
// live needs that host. Only that page: the booking pages and their other links post to the app only.
test("the booking pay page may post on to Stripe's Payment Links, and only that page", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  expect(cspFor("/b/pay/tok", "n")).toBe(policy("n", "'none'", { forms: " https://buy.stripe.com" }));
  for (const path of ["/b/t/tok", "/b/northside/visit", "/b/confirm/tok"]) expect(cspFor(path, "n"), path).toContain("form-action 'self';");
});

test("next dev allows eval for React's dev tools, and fetches may go to Supabase's own address and its Realtime socket", () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:56321/");
  expect(cspFor("/hq", "n")).toBe(policy("n", "'none'", { dev: true, supabase: " http://127.0.0.1:56321 ws://127.0.0.1:56321", calls: true }));
});

test("a hosted Supabase gets its secure Realtime socket", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  expect(cspFor("/hq", "n")).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co wss://voice-js.roaming.twilio.com ");
});

test("the /api routes the proxy runs on keep the config's own policy (they answer data, never a page)", () => {
  for (const path of ["/api/shell", "/api/oauth/google/callback"]) expect(cspFor(path, "n"), path).toBeNull();
});

// The connect invite link (/c/<token>, Task 69): its one button posts to /c/<token>/start, which answers 303 to the provider's own sign-in
// page, and Chromium holds a form's redirect to form-action too. So that page's forms may also go to Google's sign-in page (its test
// stand-in outside production, as googleUrl reads it) and to Stripe's Connect page, exactly the hosts INVITE_STARTERS send to.
test("a connect invite's page may post on to Google's and Stripe's sign-in pages, and only those", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("GOOGLE_BASE_URL", "");
  for (const path of ["/c/tok", "/c/tok/start"]) {
    expect(cspFor(path, "n"), path).toBe(policy("n", "'none'", { forms: " https://accounts.google.com https://connect.stripe.com" }));
  }
  vi.stubEnv("GOOGLE_BASE_URL", "http://127.0.0.1:4798/");
  expect(cspFor("/c/tok", "n")).toContain("form-action 'self' http://127.0.0.1:4798 https://connect.stripe.com;");
  // in production a test address is refused: the policy names Google's own page
  vi.stubEnv("NODE_ENV", "production");
  expect(cspFor("/c/tok", "n")).toContain("form-action 'self' https://accounts.google.com https://connect.stripe.com;");
  expect(cspFor("/hq", "n")).toContain("form-action 'self';"); // every other page posts to the app only
});
