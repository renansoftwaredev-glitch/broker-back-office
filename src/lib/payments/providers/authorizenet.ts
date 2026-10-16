// Authorize.net on the client's own merchant account (engine Task 41, Ruling EN192; facts in task-41-verify.md). There is no payment
// link or invoice API (row 8), so a link is our own page, /pay/<token>: a click there asks Authorize.net for a fresh Accept Hosted form
// token (it lives 15 minutes, rows 2, 9) and posts the customer to Authorize.net's page, where the card is typed. The amount is the
// invoice's, never the address's. Our reference goes in order.invoiceNumber (20 characters at most, row 3). "Paid" comes only from a
// signed webhook plus a re-fetch of the transaction (rows 5, 33-35), never from the return page. Refunds and voids are chosen by the
// live transaction status (rows 39-43) and sent at most once (row 46: there is no idempotency key). The keys come from Vault for one call
// and never go into an error or a log; card data never reaches Trifecta (only the masked last four, read for a refund, row 42).
import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import { ANET_EVENTS } from "@/lib/connectors/authorizenet/spec";
import { testBase } from "@/lib/connectors/test-override";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { PayContext, PaymentEvent, PaymentProvider } from "../provider";

export type AnetCredentials = { loginId: string; transactionKey: string; signatureKey: string };

// ---------------------------------------------------------------- hosts (row 20)

// AUTHORIZENET_SANDBOX=true sends everything to the sandbox (a staging deployment with Authorize.net sandbox accounts); otherwise
// production. AUTHORIZENET_BASE_URL (tests only: the mock) replaces the API host and the payment form's host; it carries no credential.
// Read at call time, through testBase: refused in production (Task 89).
function hosts(): { api: string; form: string } {
  const base = testBase("AUTHORIZENET_BASE_URL");
  if (base) return { api: base, form: base };
  return process.env.AUTHORIZENET_SANDBOX === "true"
    ? { api: "https://apitest.authorize.net", form: "https://test.authorize.net" }
    : { api: "https://api.authorize.net", form: "https://accept.authorize.net" };
}
/** Where the customer's browser posts the form token (row 6). */
export const anetFormUrl = () => `${hosts().form}/payment/payment`;

// ---------------------------------------------------------------- the API (rows 14, 21, 22)

// An answer's error code as a ProviderError: the keys refused (E00007) or the account not active (E00008) is auth (401: the step holds for
// a reconnect); access denied (E00011, the Transaction Details API switch, row 47) is 403, auth too; "try again" (E00001) is 503;
// anything else Authorize.net refused, nothing happened (400). A transaction's own refusal is ANET_TX_<code> (400).
const AUTH = new Set(["E00007", "E00008"]);
function anetError(body: unknown): ProviderError {
  const messages = (body as { messages?: { message?: { code?: unknown }[] } } | null)?.messages;
  const code = messages?.message?.[0]?.code;
  const tx = (body as { transactionResponse?: { errors?: { errorCode?: unknown }[] } } | null)?.transactionResponse?.errors?.[0]?.errorCode;
  if (typeof tx === "string" && /^\d{1,6}$/.test(tx)) return new ProviderError(`ANET_TX_${tx}`, 400, true, null);
  if (typeof code !== "string" || !/^E\d{5}$/.test(code)) return new ProviderError("ANET_ERROR", 400, true, null);
  const status = AUTH.has(code) ? 401 : code === "E00011" ? 403 : code === "E00001" ? 503 : 400;
  return new ProviderError(`ANET_${code}`, status, true, null);
}

// Authorize.net's JSON starts with a byte-order mark [A: seen in its SDKs; harmless when absent].
async function readJson(response: Response): Promise<unknown> {
  const text = (await response.text()).replace(/^﻿/, "");
  if (text.length > 1_048_576) throw new ProviderError("ANET_ANSWER_INVALID", response.status, true, null);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ProviderError("ANET_ANSWER_INVALID", response.status, true, null);
  }
}

/** The request as the API takes it: one root element, merchantAuthentication first, then the rest in the reference's order (row 21). */
const merchant = (creds: AnetCredentials) => ({ name: creds.loginId, transactionKey: creds.transactionKey });
export function anetRequest(name: string, creds: AnetCredentials, body: Record<string, unknown>): Record<string, unknown> {
  return { [name]: { merchantAuthentication: merchant(creds), ...body } };
}

/** One call to the XML/JSON API. Its answer, or a ProviderError (the codes above, ANET_TIMEOUT, ANET_HTTP_<n> …). */
export async function anetCall<T>(request: Record<string, unknown>): Promise<T> {
  const response = await providerFetch("anet", `${hosts().api}/xml/v1/request.api`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(request) });
  const body = await readJson(response);
  if ((body as { messages?: { resultCode?: unknown } } | null)?.messages?.resultCode !== "Ok") throw anetError(body);
  return body as T;
}

// The webhook REST API (rows 25, 26): HTTP Basic with the API Login ID and the Transaction Key.
async function restCall<T>(creds: AnetCredentials, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T | null> {
  const response = await providerFetch("anet", `${hosts().api}/rest/v1${path}`, {
    method,
    headers: { authorization: `Basic ${Buffer.from(`${creds.loginId}:${creds.transactionKey}`).toString("base64")}`, accept: "application/json", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return method === "DELETE" ? null : ((await readJson(response)) as T);
}

/** Connect's checks (row 22, row 47): the keys work, and the transactions can be read (E00011 otherwise). */
export async function checkKeys(creds: AnetCredentials): Promise<void> {
  await anetCall(anetRequest("authenticateTestRequest", creds, {}));
  await anetCall(anetRequest("getUnsettledTransactionListRequest", creds, { paging: { limit: 1, offset: 1 } }));
}

// ---------------------------------------------------------------- the client's connection

type Connection = { id: number; status: string; account_ref: string | null; vault_secret_name: string | null; last_error_code: string | null; hook_key: string | null };

/** The client's Authorize.net connection row, or null. */
export async function anetConnection(db: ScopedDb): Promise<Connection | null> {
  const { data, error } = await db.select("connections", "id, status, account_ref, vault_secret_name, last_error_code, hook_key").eq("provider", "authorize_net").maybeSingle();
  if (error) throw new DbError("read the Authorize.net connection", error.code);
  return data as Connection | null;
}

/**
 * The client's keys from Vault, for one call. None (or a connect that never finished) is CONNECTION_MISSING, nothing sent; a connection
 * Authorize.net stopped is auth (401), so a payment step holds with CONNECTION_INVALID until the owner connects again. `stopped`: read the
 * keys of a stopped connection too (the webhook's signature check).
 */
export async function anetCredentials(db: ScopedDb, opts: { stopped?: boolean } = {}): Promise<AnetCredentials> {
  const row = await anetConnection(db);
  if (!row || row.status === "pending" || !row.vault_secret_name || !row.account_ref) throw new ProviderError("CONNECTION_MISSING", 400, false, null);
  if (row.status !== "connected" && !opts.stopped) throw new ProviderError(row.last_error_code?.startsWith("ANET_") ? row.last_error_code : "ANET_E00007", 401, false, null);
  const secret = await db.rpc("connection_secret_read", { p_name: row.vault_secret_name });
  if (secret.error) throw new DbError("read the Authorize.net keys", secret.error.code);
  const keys = parseKeys(secret.data);
  if (!keys) throw new ProviderError("CONNECTION_MISSING", 400, false, null);
  return { loginId: row.account_ref, ...keys };
}

// The Vault secret is the two keys as JSON (the API Login ID is the connection's account_ref).
export const storedKeys = (keys: { transactionKey: string; signatureKey: string }) => JSON.stringify({ transactionKey: keys.transactionKey, signatureKey: keys.signatureKey });
function parseKeys(secret: unknown): { transactionKey: string; signatureKey: string } | null {
  if (typeof secret !== "string") return null;
  try {
    const value = JSON.parse(secret) as { transactionKey?: unknown; signatureKey?: unknown };
    return typeof value.transactionKey === "string" && typeof value.signatureKey === "string" ? { transactionKey: value.transactionKey, signatureKey: value.signatureKey } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the webhook in the client's account (rows 25-28, 36)

type Webhook = { webhookId?: unknown; url?: unknown; status?: unknown; eventTypes?: unknown };
const WEBHOOK_NAME = "Trifecta payments";

/** The webhook to `url` in the client's account: made, or switched back on with our events when it is there already (row 36). */
export async function ensureAnetWebhook(creds: AnetCredentials, url: string): Promise<void> {
  const list = (await restCall<Webhook[]>(creds, "GET", "/webhooks")) ?? [];
  const found = (Array.isArray(list) ? list : []).slice(0, 100).find((w) => w.url === url);
  const events = [...ANET_EVENTS];
  if (!found) {
    await restCall(creds, "POST", "/webhooks", { name: WEBHOOK_NAME, url, eventTypes: events, status: "active" });
    return;
  }
  const same = Array.isArray(found.eventTypes) && events.every((e) => (found.eventTypes as unknown[]).includes(e));
  if (found.status !== "active" || !same) {
    if (typeof found.webhookId !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(found.webhookId)) throw new ProviderError("ANET_ANSWER_INVALID", 200, true, null);
    await restCall(creds, "PUT", `/webhooks/${found.webhookId}`, { url, eventTypes: events, status: "active" });
  }
}

/** Disconnect: our webhooks to `url` removed from the client's account (best effort: the caller logs a failure). */
export async function removeAnetWebhook(creds: AnetCredentials, url: string): Promise<void> {
  const list = (await restCall<Webhook[]>(creds, "GET", "/webhooks")) ?? [];
  for (const w of (Array.isArray(list) ? list : []).slice(0, 100)) {
    if (w.url === url && typeof w.webhookId === "string" && /^[A-Za-z0-9-]{1,64}$/.test(w.webhookId)) await restCall(creds, "DELETE", `/webhooks/${w.webhookId}`);
  }
}

/** The webhook's address for a connection: one per connection, its random key in the path (no query string, row 28). */
// Task 92 (C06): the address names the connection's random key (connections.hook_key, as Calendly's), never its number, so nobody who
// does not have the address can post to it and count refusals against the client's health
export const anetHookUrl = (hookKey: string) => appUrl(`/api/hooks/authorizenet/${hookKey}`);

/** Where our webhook is now for a connection: its key's address, or, for one made before Task 92 (no key yet), the old numbered one. */
// ponytail: the numbered fallback lives until every connection made before Task 92 has connected again (docs/go-live.md 11 (d)); then drop it
export const anetHookUrlOf = (row: { id: number; hook_key: string | null }) => appUrl(`/api/hooks/authorizenet/${row.hook_key ?? row.id}`);

// ---------------------------------------------------------------- our reference and the pay link

/** Our reference for a link or invoice made under `key`: 20 capital letters and digits (row 3), the same on every retry of that key. */
export const anetRef = (clientId: number, key: string) => `T${createHash("sha256").update(`${clientId}:${key}`).digest("hex").slice(0, 19).toUpperCase()}`;

const SECRET_MIN_BYTES = 32;
const PAY = /^([A-Za-z0-9_-]{1,100})\.([A-Za-z0-9_-]{43})$/;
const REF = /^T[0-9A-F]{19}$/;
const payTag = (secret: string, body: string) => createHmac("sha256", secret).update(`pay.${body}`).digest("base64url");

/** The /pay/ token: the client and our reference, signed with LINK_TOKEN_SECRET (made by the server only, EN153). Throws LINK_SECRET_MISSING. */
export function payToken(clientId: number, ref: string, secret = process.env.LINK_TOKEN_SECRET): string {
  if (secret === undefined || Buffer.byteLength(secret, "utf8") < SECRET_MIN_BYTES) throw new Error("LINK_SECRET_MISSING");
  const body = Buffer.from(`${clientId}.${ref}`).toString("base64url");
  return `${body}.${payTag(secret, body)}`;
}

/** The token's client and reference, or null for anything else (a changed token, another secret, no secret). */
export function readPayToken(token: string): { clientId: number; ref: string } | null {
  const secret = process.env.LINK_TOKEN_SECRET;
  const match = PAY.exec(token);
  if (!secret || Buffer.byteLength(secret, "utf8") < SECRET_MIN_BYTES || !match) return null;
  const [, body, given] = match as unknown as [string, string, string];
  const expected = Buffer.from(payTag(secret, body));
  if (expected.length !== Buffer.byteLength(given) || !timingSafeEqual(expected, Buffer.from(given))) return null;
  const [client, ref, ...rest] = Buffer.from(body, "base64url").toString("utf8").split(".");
  const clientId = Number(client);
  return rest.length === 0 && Number.isSafeInteger(clientId) && clientId > 0 && ref && REF.test(ref) ? { clientId, ref } : null;
}

// ---------------------------------------------------------------- the hosted payment page (rows 1-7, 11, 12)

export type HostedPage = { amountCents: number; ref: string; description: string; email: string | null; business: string; returnUrl: string; cancelUrl: string };

const dollars = (cents: number) => (cents / 100).toFixed(2);
const setting = (settingName: string, value: Record<string, unknown>) => ({ settingName, settingValue: JSON.stringify(value) });

/** getHostedPaymentPageRequest in the reference's order: a sale for the amount, our reference, the receipt naming the business only. */
export function hostedPageRequest(creds: AnetCredentials, page: HostedPage) {
  return {
    getHostedPaymentPageRequest: {
      merchantAuthentication: merchant(creds),
      refId: page.ref,
      transactionRequest: {
        transactionType: "authCaptureTransaction",
        amount: dollars(page.amountCents),
        order: { invoiceNumber: page.ref, description: page.description.slice(0, 255) },
        ...(page.email && { customer: { email: page.email } }),
      },
      hostedPaymentSettings: {
        setting: [
          setting("hostedPaymentReturnOptions", { showReceipt: true, url: page.returnUrl, urlText: "Continue", cancelUrl: page.cancelUrl, cancelUrlText: "Cancel" }),
          setting("hostedPaymentButtonOptions", { text: "Pay" }),
          setting("hostedPaymentPaymentOptions", { cardCodeRequired: true, showCreditCard: true, showBankAccount: false }),
          setting("hostedPaymentOrderOptions", { show: true, merchantName: page.business.slice(0, 100) }),
        ],
      },
    },
  };
}

/** A fresh form token for the customer's click. */
export async function hostedPageToken(creds: AnetCredentials, page: HostedPage): Promise<string> {
  const answer = await anetCall<{ token?: unknown }>(hostedPageRequest(creds, page));
  if (typeof answer.token !== "string" || answer.token.length < 1 || answer.token.length > 8192) throw new ProviderError("ANET_ANSWER_INVALID", 200, true, null);
  return answer.token;
}

// ---------------------------------------------------------------- a transaction, re-fetched (row 35)

export type AnetTransaction = {
  transId: string;
  refTransId: string | null;
  transactionType: string;
  transactionStatus: string;
  responseCode: number;
  authAmountCents: number;
  invoiceNumber: string | null;
  cardLast4: string | null;
  submittedAt: string | null;
};
export const TRANS_ID = /^\d{1,30}$/;
const cents = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};
const str = (value: unknown, max = 255) => (typeof value === "string" && value.length >= 1 && value.length <= max ? value : null);

/** getTransactionDetails: what the transaction is now. A transaction Authorize.net cannot find (E00040) is null. */
export async function transactionDetails(creds: AnetCredentials, transId: string): Promise<AnetTransaction | null> {
  if (!TRANS_ID.test(transId)) return null;
  let answer: { transaction?: Record<string, unknown> };
  try {
    answer = await anetCall(anetRequest("getTransactionDetailsRequest", creds, { transId }));
  } catch (error) {
    if (error instanceof ProviderError && error.code === "ANET_E00040") return null;
    throw error;
  }
  const t = answer.transaction ?? {};
  const card = str(((t.payment as { creditCard?: { cardNumber?: unknown } } | undefined)?.creditCard?.cardNumber), 32);
  const ref = str(t.refTransId, 30);
  return {
    transId: str(t.transId, 30) ?? transId,
    refTransId: ref && ref !== "0" && TRANS_ID.test(ref) ? ref : null,
    transactionType: str(t.transactionType, 64) ?? "",
    transactionStatus: str(t.transactionStatus, 64) ?? "",
    responseCode: Number(t.responseCode) || 0,
    authAmountCents: cents(t.authAmount),
    invoiceNumber: str((t.order as { invoiceNumber?: unknown } | undefined)?.invoiceNumber, 20),
    cardLast4: card && /\d{4}$/.test(card) ? card.slice(-4) : null,
    submittedAt: str(t.submitTimeUTC, 64) && !Number.isNaN(Date.parse(t.submitTimeUTC as string)) ? new Date(t.submitTimeUTC as string).toISOString() : null,
  };
}

// ---------------------------------------------------------------- what a notification means (rows 31-35)

export type AnetEffect =
  | { kind: "payment"; event: PaymentEvent }
  | { kind: "refund"; refundId: string; paymentRef: string; cents: number; at: string | null }
  | { kind: "void"; paymentRef: string }
  | { kind: "none" };

const P = "net.authorize.payment.";
const PAYMENT_EVENTS = new Set([`${P}authcapture.created`, `${P}capture.created`, `${P}priorAuthCapture.created`, `${P}fraud.approved`, `${P}fraud.declined`]);
const CAPTURED = new Set(["capturedPendingSettlement", "settledSuccessfully"]);

/**
 * What one notification changes, from the transaction re-fetched now (never the payload's copy). A payment needs our reference
 * (order.invoiceNumber): paid only when approved (responseCode 1) and captured, or captured after a held review was approved; a decline,
 * an error or a declined review is a failed payment; held for review waits (row 33). A refund names its original through refTransId
 * (row 34); a void names the voided transaction itself. Anything else changes nothing.
 */
export function notificationEffect(eventType: string, tx: AnetTransaction): AnetEffect {
  const at = tx.submittedAt ?? new Date().toISOString();
  if (PAYMENT_EVENTS.has(eventType)) {
    if (!tx.invoiceNumber || tx.authAmountCents <= 0) return { kind: "none" };
    const base = { providerPaymentId: tx.transId, providerInvoiceId: tx.invoiceNumber, amountCents: tx.authAmountCents, method: "card", occurredAt: at };
    if (eventType === `${P}fraud.declined` || tx.responseCode === 2 || tx.transactionStatus === "declined")
      return { kind: "payment", event: { type: "failed", ...base, failureCode: "ANET_DECLINED" } };
    if (tx.responseCode === 3) return { kind: "payment", event: { type: "failed", ...base, failureCode: "ANET_ERROR" } };
    if (CAPTURED.has(tx.transactionStatus) && (tx.responseCode === 1 || eventType === `${P}fraud.approved`)) return { kind: "payment", event: { type: "succeeded", ...base } };
    return { kind: "none" };
  }
  if (eventType === `${P}refund.created`) {
    return tx.responseCode === 1 && tx.refTransId && tx.authAmountCents > 0 ? { kind: "refund", refundId: tx.transId, paymentRef: tx.refTransId, cents: tx.authAmountCents, at: tx.submittedAt } : { kind: "none" };
  }
  if (eventType === `${P}void.created`) return tx.transactionStatus === "voided" ? { kind: "void", paymentRef: tx.transId } : { kind: "none" };
  return { kind: "none" };
}

/** X-ANET-Signature: "sha512=" and the HMAC-SHA512 of the raw body with the Signature Key as a plain string, hex in either case (row 30). */
export function anetSignatureOk(raw: string, header: string | null, signatureKey: string): boolean {
  const given = /^sha512=([0-9a-f]{128})$/i.exec(header?.trim() ?? "")?.[1]?.toLowerCase();
  if (!given || !signatureKey) return false;
  const expected = createHmac("sha512", signatureKey).update(raw, "utf8").digest("hex");
  return timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}

// ---------------------------------------------------------------- the provider

// A link or a hosted invoice is our /pay/ page for our reference: nothing is sent to Authorize.net until the customer clicks (the
// amount is the invoice row's, which the caller writes with this reference). The connection must be there.
async function payLink(ctx: PayContext, key: string): Promise<{ providerInvoiceId: string; url: string }> {
  const row = await anetConnection(ctx.db);
  if (!row || row.status === "pending") throw new ProviderError("CONNECTION_MISSING", 400, false, null);
  if (row.status !== "connected") throw new ProviderError(row.last_error_code?.startsWith("ANET_") ? row.last_error_code : "ANET_E00007", 401, false, null);
  const ref = anetRef(ctx.clientId, key);
  let url: string;
  try {
    url = appUrl(`/pay/${payToken(ctx.clientId, ref)}`);
  } catch (error) {
    throw new ProviderError(error instanceof Error && error.message === "LINK_SECRET_MISSING" ? "LINK_SECRET_MISSING" : "APP_URL_MISSING", 400, false, null);
  }
  // a customer's pay link is https only (invoices.hosted_url's check): a local http address cannot make one
  if (!url.startsWith("https://")) throw new ProviderError("APP_URL_NOT_HTTPS", 400, false, null);
  return { providerInvoiceId: ref, url };
}

// Before settlement only a void, and only of the whole amount; after it a refund, for up to what was settled (rows 39-43).
const VOIDABLE = new Set(["capturedPendingSettlement", "authorizedPendingCapture", "FDSPendingReview", "FDSAuthorizedPendingReview"]);

async function refundOnce(ctx: PayContext, transId: string, refundCents: number, key: string): Promise<void> {
  if (!TRANS_ID.test(transId) || !(refundCents > 0)) throw new ProviderError("REFUND_NOT_SUPPORTED", 400, false, null);
  const creds = await anetCredentials(ctx.db);
  const begun = await ctx.db.rpc("provider_request_begin", { p_provider: "authorize_net", p_request_key: key });
  if (begun.error) throw new DbError("start the refund", begun.error.code);
  if (begun.data === "done") return;
  if (begun.data !== "go") throw new ProviderError("ANET_OUTCOME_UNKNOWN", null, true, null);
  const finish = async (status: "done" | "failed" | "unknown") => {
    const { error } = await ctx.db.rpc("provider_request_finish", { p_provider: "authorize_net", p_request_key: key, p_status: status });
    if (error) console.error("authorize.net: refund state not saved", { code: `DB_${error.code}`, clientId: ctx.clientId });
  };
  // read first: nothing is sent yet, so a failure here may be tried again
  let tx: AnetTransaction | null;
  try {
    tx = await transactionDetails(creds, transId);
  } catch (error) {
    await finish("failed");
    throw error instanceof ProviderError ? new ProviderError(error.code, error.status, false, error.retryAfterMs) : error;
  }
  let request: Record<string, unknown>;
  if (tx && VOIDABLE.has(tx.transactionStatus)) {
    if (refundCents < tx.authAmountCents) {
      await finish("failed");
      throw new ProviderError("ANET_PARTIAL_BEFORE_SETTLEMENT", 400, false, null);
    }
    request = anetRequest("createTransactionRequest", creds, { refId: anetRef(ctx.clientId, key), transactionRequest: { transactionType: "voidTransaction", refTransId: transId } });
  } else if (tx && tx.transactionStatus === "settledSuccessfully" && tx.cardLast4) {
    request = anetRequest("createTransactionRequest", creds, {
      refId: anetRef(ctx.clientId, key),
      transactionRequest: {
        transactionType: "refundTransaction",
        amount: dollars(refundCents),
        payment: { creditCard: { cardNumber: tx.cardLast4, expirationDate: "XXXX" } },
        refTransId: transId,
      },
    });
  } else {
    await finish("failed");
    throw new ProviderError("ANET_NOT_REFUNDABLE", 400, false, null);
  }
  // then the one send: an answer that refused it changed nothing (failed: it may be sent again); a lost answer is never sent again
  try {
    const answer = await anetCall<{ transactionResponse?: { responseCode?: unknown } }>(request);
    if (String(answer.transactionResponse?.responseCode) !== "1") throw anetError(answer);
  } catch (error) {
    const refused = error instanceof ProviderError && error.status !== null && error.status < 500 && error.code !== "ANET_ANSWER_INVALID";
    await finish(refused ? "failed" : "unknown");
    throw refused ? error : new ProviderError("ANET_OUTCOME_UNKNOWN", null, true, null);
  }
  await finish("done");
}

export const authorizeNetProvider: PaymentProvider = {
  key: "authorize_net",
  createLink: (ctx, _input, key) => payLink(ctx, key),
  async createInvoice(ctx, _input, key) {
    return { ...(await payLink(ctx, key)), number: "" };
  },
  // Our own page stops taking payments as soon as the invoice here is void or closed: nothing to change at Authorize.net. A hosted page
  // already opened keeps its token for at most 15 minutes (row 2).
  async voidInvoice() {},
  async deactivateLink() {},
  refund: (ctx, providerPaymentId, refundCents, key) => refundOnce(ctx, providerPaymentId, refundCents, key),
  // The interface's reader checks the signature only (`secret` is the Signature Key): the payment itself is re-fetched with the client's
  // keys by the webhook route (api/hooks/authorizenet/[hookKey]), so this answers [] for a signed body and null otherwise.
  async parseWebhook(raw, headers, secret) {
    return anetSignatureOk(raw, headers.get("x-anet-signature"), secret) ? [] : null;
  },
};
