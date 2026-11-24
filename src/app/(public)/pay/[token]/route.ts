import { randomBytes } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { DbError, logCode } from "@/lib/automation/errors";
import { formatMoney } from "@/lib/money";
import { anetCredentials, anetFormUrl, hostedPageToken, payTokenIds, payTokenOk } from "@/lib/payments/providers/authorizenet";
import { tokenHash } from "@/lib/proposals/token";
import { addressKey, perMinute } from "@/lib/rate-limit";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";

// /pay/<token> (engine Task 41, Ruling EN192 1): the customer's pay page for an invoice or payment link on the client's own Authorize.net
// account. Authorize.net has no payment link (task-41-verify.md row 8) and its form token lives 15 minutes and must be posted (rows 2, 6,
// 9), so the link is ours. Outside the proxy (src/proxy.ts): no sign-in, no cookies; the token (the client and our reference, signed by the
// server with the reference's own key, Task SEC-2, C592) is the only check, and the amount is always the invoice's, never the address's.
// A link closes 30 days after its invoice was paid or closed, as the invoice's own link (anet_pay_open). Plain HTML that works without
// JavaScript, naming the business only, never a tool (F rule 12); it holds no card field: the card is typed on Authorize.net's page.
//   GET   the business, what it is for, the amount due and one "Pay" button. With ?done (Authorize.net's Continue button, row 5) it
//         thanks the customer and says the payment is being confirmed: it never marks anything paid (the signed webhook does).
//   POST  the button: a fresh hosted page token at click time for the amount still due, and a form that posts it to Authorize.net's
//         page (sent at once by a one-line script; the button does it without JavaScript). Nothing is written. Each click asks
//         Authorize.net with the client's keys, so a link takes at most PAY_LIMIT clicks a minute (Task 92-2, C04); more get 429 words.
// An invoice that is not open (a draft, void, a client in Deleted) or a token that does not read gets the same 404 words; a paid one says
// so. Every answer is no-store, noindex, never framed and sends no referrer; logs carry a code and the client's id only, never the token.
// Task QF-4 (QA-2 SL1, SL6): its own policy, with a nonce made for each answer: only its own style and one-line script run, images come from
// the app only (Firefox fetches the tab's icon under the page's policy), and forms go only to this page and to the payment page's host
// (anetFormUrl: Authorize.net's, or the sandbox's).

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};
const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// the payment page's host; none when the connector refuses to start (a test override in production), where the click answers 503 anyway
const formHost = () => {
  try {
    return ` ${new URL(anetFormUrl()).origin}`;
  } catch {
    return "";
  }
};
const page = (status: number, title: string, main: string, script = "") => {
  const nonce = randomBytes(16).toString("base64");
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self'; form-action 'self'${formHost()}; base-uri 'none'; frame-ancestors 'none'`;
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(title)}</title>
<style nonce="${nonce}">
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1c1917; background: #fafaf9; }
  main { max-width: 32rem; margin: 15vh auto 0; padding: 0 1.5rem; }
  h1 { font-size: 1.375rem; line-height: 1.3; margin: 0 0 1.25rem; }
  p { margin: 0 0 1rem; }
  .note { font-size: 0.875rem; color: #57534e; }
  button { font: inherit; font-weight: 600; min-height: 44px; padding: 0.5rem 1.25rem; border: 0; border-radius: 0.5rem; color: #fff; background: #1c1917; cursor: pointer; }
  button:focus-visible { outline: 3px solid #2563eb; outline-offset: 3px; }
</style>
</head>
<body><main>${main}</main>${script && `<script nonce="${nonce}">${script}</script>`}</body>
</html>
`,
    { status, headers: { ...HEADERS, "Content-Security-Policy": policy, "Content-Type": "text/html; charset=utf-8" } },
  );
};

// At most PAY_LIMIT clicks a minute per link whose signature reads, counted once its key has checked it (keyed by the token's hash, never
// the token).
const PAY_LIMIT = 5;
const clicks = perMinute(PAY_LIMIT);
// C597 (SEC-2 review m3): every well-shaped token costs a database read before its key checks it, so an address (the first x-forwarded-for
// entry, which the host sets; an IPv6 one by its /64, fix round 1) gets at most ADDRESS_LIMIT pages and clicks a minute [A]. Every request
// is counted before the token is read, made-up ones too, so this map is bounded by the limiter's 10,000 keys, not by accepted tokens.
const ADDRESS_LIMIT = 60;
const visits = perMinute(ADDRESS_LIMIT);
function tooManyFrom(request: Request): boolean {
  const address = `ip:${addressKey(request.headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 100) || "unknown")}`;
  if (visits.full(address)) return true;
  visits.add(address);
  return false;
}
const tooMany = () => {
  const answer = page(429, "Too many tries", "<h1>Too many tries.</h1><p>Wait a minute, then open the payment link again.</p>");
  answer.headers.set("Retry-After", "60");
  return answer;
};

const gone = () => page(404, "Link not active", "<h1>This payment link is no longer active.</h1>");
const failed = (code: string, clientId?: number) => {
  console.error("pay page failed", { code, clientId });
  return page(500, "Something went wrong", "<h1>Something went wrong.</h1><p>Please try again.</p>");
};

type Invoice = { id: number; number: string | null; status: string; total_cents: number; amount_paid_cents: number; description: string | null; title: string | null; contact_id: number | null };
type Found = { clientId: number; ref: string; token: string; db: ScopedDb; business: string; invoice: Invoice };

// The token's invoice (ours, on Authorize.net) and the business's name as its invoices show it (Task 34a's setting, else the client's
// name), or null when there is none to show. A client in Deleted shows nothing.
async function lookup(token: string): Promise<Found | null> {
  const ids = payTokenIds(token);
  if (!ids) return null;
  const admin = createAdminSupabase();
  const db = scopedDb(admin, ids.clientId);
  // SEC-2 (C592): the reference's key checks the token; null when its invoice is not there or its link closed
  const open = await db.rpc("anet_pay_open", { p_ref: ids.ref });
  if (open.error) throw new DbError("read the pay link", open.error.code);
  const opened = open.data as { key: string | null } | null;
  if (!opened || !payTokenOk(token, opened.key)) return null;
  const client = await admin.from("clients").select("name, deleted_at").eq("id", ids.clientId).maybeSingle();
  if (client.error) throw new DbError("read the client", client.error.code);
  if (!client.data || client.data.deleted_at !== null) return null;
  const [invoice, settings] = await Promise.all([
    db.select("invoices", "id, number, status, total_cents, amount_paid_cents, description, title, contact_id").eq("provider", "authorize_net").eq("provider_invoice_id", ids.ref).maybeSingle(),
    db.select("payment_settings", "business_name").maybeSingle(),
  ]);
  if (invoice.error) throw new DbError("read the invoice", invoice.error.code);
  if (settings.error) throw new DbError("read the invoice settings", settings.error.code);
  if (!invoice.data) return null;
  const business = (settings.data as { business_name: string | null } | null)?.business_name?.trim() || client.data.name;
  return { clientId: ids.clientId, ref: ids.ref, token, db, business, invoice: invoice.data as Invoice };
}

const due = (invoice: Invoice) => Math.max(invoice.total_cents - invoice.amount_paid_cents, 0);
const payable = (invoice: Invoice) => ["open", "partially_paid"].includes(invoice.status) && due(invoice) > 0;
const paidPage = (found: Found) => page(200, "Paid", `<h1>This is paid. Thank you.</h1><p>${escape(found.business)}</p>`);

export async function GET(request: Request, { params }: RouteContext<"/pay/[token]">) {
  if (tooManyFrom(request)) return tooMany();
  let clientId: number | undefined;
  try {
    const found = await lookup((await params).token);
    if (!found) return gone();
    clientId = found.clientId;
    const { invoice, business } = found;
    if (invoice.status === "paid") return paidPage(found);
    if (!payable(invoice)) return gone(); // review M3: never thanks for a void or draft invoice
    if (new URL(request.url).searchParams.has("done")) {
      return page(200, "Thank you", `<h1>Thank you.</h1><p>Your payment to ${escape(business)} is being confirmed. You can close this page.</p>`);
    }
    const amount = escape(formatMoney(due(invoice)));
    const what = invoice.description ?? invoice.title;
    return page(
      200,
      `Pay ${business}`,
      `<h1>Pay ${escape(business)}</h1>
${what ? `<p>${escape(what)}</p>` : ""}<p>Amount due: <strong>${amount}</strong></p>
<form method="post"><button type="submit">Pay ${amount}</button></form>
<p class="note">You enter your card on the secure payment page that opens next.</p>`,
    );
  } catch (error) {
    return failed(error instanceof DbError ? `DB_${error.code ?? "UNKNOWN"}` : "UNEXPECTED", clientId);
  }
}

export async function POST(request: Request, { params }: RouteContext<"/pay/[token]">) {
  if (tooManyFrom(request)) return tooMany();
  let clientId: number | undefined;
  try {
    const token = (await params).token;
    const found = await lookup(token); // first, so a made-up token is never counted (fix round 1, m1): only its key checks it (SEC-2)
    if (!found) return gone();
    if (clicks.full(tokenHash(token))) return tooMany();
    clicks.add(tokenHash(token));
    clientId = found.clientId;
    const { invoice, business, db } = found;
    if (invoice.status === "paid") return paidPage(found);
    if (!payable(invoice)) return gone();
    let email: string | null = null;
    if (invoice.contact_id !== null) {
      const contact = await db.select("contacts", "email").eq("id", invoice.contact_id).maybeSingle();
      if (contact.error) throw new DbError("read the contact", contact.error.code);
      const address = (contact.data as { email: string | null } | null)?.email?.trim() ?? "";
      email = /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(address) ? address : null;
    }
    let formToken: string;
    try {
      const creds = await anetCredentials(db);
      const back = appUrl(`/pay/${found.token}`);
      formToken = await hostedPageToken(creds, {
        amountCents: due(invoice),
        ref: found.ref,
        // review M2: Authorize.net's page and receipt show our reference as the invoice number, so the description leads with ours
        description: [invoice.number, invoice.description ?? invoice.title ?? "Payment"].filter(Boolean).join(" · ").slice(0, 255),
        email,
        business,
        returnUrl: `${back}?done=1`,
        cancelUrl: back,
      });
    } catch (error) {
      console.error("pay page: no payment page", { code: logCode(error), clientId }); // SEC-1 fix round 1 (M1): never a message
      return page(503, "Not available", `<h1>Payment is not available right now.</h1><p>Please try again later, or contact ${escape(business)}.</p>`);
    }
    return page(
      200,
      "Opening the payment page",
      `<h1>Opening the secure payment page…</h1>
<form id="pay" method="post" action="${escape(anetFormUrl())}"><input type="hidden" name="token" value="${escape(formToken)}"><button type="submit">Continue to the secure payment page</button></form>`,
      `document.getElementById("pay").submit();`,
    );
  } catch (error) {
    return failed(error instanceof DbError ? `DB_${error.code ?? "UNKNOWN"}` : "UNEXPECTED", clientId);
  }
}
