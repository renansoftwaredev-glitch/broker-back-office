// The Content-Security-Policy of every page (Task 92-2, C10; Task QF-4, QA-2 SL1 and SL6), sent by the proxy with a nonce made for that one
// request. Scripts run only with the nonce: Next puts it on its own scripts (it reads it from the request's policy) and the root layout on
// the theme script; 'strict-dynamic' lets those load Next's chunks, and 'self' is the fallback of browsers that predate it. No inline script
// without it and no eval in a production build (`next dev` needs eval for React's dev tools). Styles from the app and inline (React's style
// attributes); images also data:, blob: (photos, the QR code) and https: (a business's logo); fetches to the app and to Supabase (sign-in,
// the signed links of vault files; Task R4a-3: the inbox's live updates open a socket to Supabase Realtime, which http(s): does not cover,
// so its ws(s): origin too); workers (pdf.js) and frames from the app; no plugins (but on the document link, below); no other <base>; forms
// to the app only (the customer's pay page, /pay/, sends its own policy with Authorize.net's form host: it is not a page of the app).
// Every page renders per request, which a nonce needs (ruling EN782: security over a static /login).
import { testBase } from "@/lib/connectors/test-override";

const origin = (env: NodeJS.ProcessEnv) =>
  URL.canParse(env.NEXT_PUBLIC_SUPABASE_URL ?? "") ? new URL(env.NEXT_PUBLIC_SUPABASE_URL!).origin : null;

// Task R4b-2: the app's pages (not the public links) also reach the browser dialer's hosts, exactly as Twilio's "Network connectivity
// requirements" page lists them for the Voice JavaScript SDK 2.x: the signalling socket (the "roaming" default, then the edge that answered,
// where the SDK reconnects), the Insights gateway (global, then the account's home region) and the SDK's sounds (fetched, then played).
const TWILIO_CONNECT = [
  ...["roaming", "ashburn", "umatilla", "sao-paulo", "frankfurt", "dublin", "sydney", "singapore", "tokyo"].map((edge) => `wss://voice-js.${edge}.twilio.com`),
  "https://eventgw.twilio.com",
  ...["au1", "ie1", "us1"].map((region) => `https://eventgw.${region}.twilio.com`),
  "https://sdk.twilio.com",
].join(" ");

type Kind = { ancestors: "'none'" | "*"; objects?: string; calls?: boolean; forms?: string };
function policy(nonce: string, { ancestors, objects = "'none'", calls = false, forms = "" }: Kind, env: NodeJS.ProcessEnv): string {
  const at = origin(env);
  const supabase = at ? ` ${at} ${at.replace(/^http/, "ws")}` : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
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
}

// The public links (proposal, document, signer, invoice, estimate, connect invite, partner portal, application, booking, the customer's pay
// page's addresses, unsubscribe and review; fix round 1, Minor 2): no dialer.
const LINK = /^\/(?:p|d|s|i|e|c|partners|apply|b|pay|u|r)(?:\/|$)/;
// Task R5b-3 and R5c-1: a calendar's own booking page and a group's page may be shown inside any site's frame (businesses embed them);
// never a token page (/b/t/, /b/confirm/, /b/cancel/, /b/reschedule/, /b/pay/). Browsers that know frame-ancestors ignore X-Frame-Options.
const EMBED = /^\/b\/(?!(?:t|confirm|cancel|reschedule|pay)\/)[^/]+\/(?:g\/)?[^/]+$/;

// The connect invite link (/c/<token>, Task 69): its one button posts to /c/<token>/start, which answers 303 to the provider's own sign-in
// page, and Chromium holds a form's redirect to form-action too. So those forms may also go on to the hosts INVITE_STARTERS send to: Google's
// sign-in page (its test stand-in outside production, as googleUrl reads it; a refused override leaves Google's own) and Stripe's Connect page.
function inviteForms(): string {
  let google = "https://accounts.google.com";
  try {
    const base = testBase("GOOGLE_BASE_URL");
    if (base) google = new URL(base).origin;
  } catch {
    // a test address in production: refused (and logged) by testBase; the connect itself fails the same way
  }
  return ` ${google} https://connect.stripe.com`;
}

/** The page's policy with this request's nonce; null where the config keeps its own (the /api routes, and the signer's PDF, which the
 *  signer page frames: frame-ancestors 'self'). */
export function cspFor(pathname: string, nonce: string, env: NodeJS.ProcessEnv = process.env): string | null {
  // and the customer's pay page (/pay/<token>), a route that writes its own policy with its own nonce and Authorize.net's form host (fix
  // round 1, Minor 1: the proxy now runs on /pay/ so its other addresses' 404 gets a policy)
  if (/^\/api(?:\/|$)/.test(pathname) || /^\/s\/[^/]+\/document$/.test(pathname) || /^\/pay\/[^/]+$/.test(pathname)) return null;
  // The document link (/d/): its disclosure PDF is shown in a blob: frame, which inherits this page's policy, and the browser's PDF viewer
  // is a plugin there, so plugins from the app and blob: are allowed on this link only (Task 92-2 fix round 1, I3 ruling).
  if (/^\/d(?:\/|$)/.test(pathname)) return policy(nonce, { ancestors: "'none'", objects: "'self' blob:" }, env);
  if (EMBED.test(pathname)) return policy(nonce, { ancestors: "*" }, env);
  if (/^\/c(?:\/|$)/.test(pathname)) return policy(nonce, { ancestors: "'none'", forms: inviteForms() }, env);
  // The booking pay page (/b/pay/<token>, fix round 1, I2, ruling EN783): its form calls payDeposit, which answers 303 to the Stripe Payment
  // Link (buy.stripe.com) or to our own /pay/<token>, and Chromium holds a form's redirect to form-action (a tap before the page is live).
  // shortcut: a connected account with its own Stripe custom domain gets links on that domain (direct charges), which cannot be listed ahead;
  // such a no-JavaScript click stays refused (one with JavaScript is a navigation). Upgrade if a client sets one up.
  if (/^\/b\/pay(?:\/|$)/.test(pathname)) return policy(nonce, { ancestors: "'none'", forms: " https://buy.stripe.com" }, env);
  if (LINK.test(pathname)) return policy(nonce, { ancestors: "'none'" }, env);
  return policy(nonce, { ancestors: "'none'", calls: true }, env);
}
