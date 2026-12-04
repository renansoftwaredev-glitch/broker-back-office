// Authorize.net (engine Task 41, Ruling EN192): the pieces that decide money without a network: our reference in 20 characters, the
// /pay/ token, the webhook signature (task-41-verify.md row 30: sha512=<hex>, HMAC-SHA512 over the raw body with the Signature Key as a
// plain string), what a notification's re-fetched transaction means (rows 33, 34: paid only on responseCode 1, held waits, declines fail,
// refunds by refTransId), the hosted page request in the API reference's element order (row 21) with no bank account (row 11), and the
// Connections card.
import { createHmac } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { ConnectionsPanel } from "@/components/connections-panel";
import { CONNECTOR_CARDS } from "@/lib/automation/catalog";
import { CAPABILITIES, providerActions } from "@/lib/payments/capabilities";
import { paymentProvider, paymentProvidersFor } from "@/lib/payments/provider";
import { type AnetTransaction, anetRef, anetSignatureOk, hostedPageRequest, notificationEffect, payToken, payTokenIds, payTokenOk, reconcileEffect } from "@/lib/payments/providers/authorizenet";

const SECRET = "x".repeat(32);
const KEY = "4F0C12A1B6C3D9E8F7A6B5C4D3E2F1A0B9C8D7E6F5A4B3C2D1E0F9A8B7C6D5E4F3A2B1C0D9E8F7A6B5C4D3E2F1A0B9C8D7E6F5A4B3C2D1E0F9A8B7C6D5E4F3A2";
const sign = (raw: string, key = KEY) => `sha512=${createHmac("sha512", key).update(raw, "utf8").digest("hex").toUpperCase()}`;
const tx = (over: Partial<AnetTransaction> = {}): AnetTransaction => ({
  transId: "60001",
  refTransId: null,
  transactionType: "authCaptureTransaction",
  transactionStatus: "capturedPendingSettlement",
  responseCode: 1,
  responseReasonCode: 1,
  authAmountCents: 12_500,
  invoiceNumber: "T0123456789ABCDEF012",
  cardLast4: "1111",
  submittedAt: "2026-10-14T15:00:00.000Z",
  ...over,
});
afterEach(() => vi.unstubAllEnvs());

describe("our reference and the pay link", () => {
  test("the reference is 20 letters and digits, the same for the same key, another for another key or client", () => {
    const ref = anetRef(7, "run:1:n_link:1");
    expect(ref).toMatch(/^[A-Z0-9]{20}$/);
    expect(anetRef(7, "run:1:n_link:1")).toBe(ref);
    expect(anetRef(7, "run:1:n_link:2")).not.toBe(ref);
    expect(anetRef(8, "run:1:n_link:1")).not.toBe(ref);
  });

  // Task SEC-2 (C592): the tag is the HMAC of the client, our reference and the reference's own key (64 hex characters, held only in the
  // database); a link made before SEC-2 has none (null) and is the HMAC of the ids alone, as before
  test("a pay token names its client and reference, and checks only with its reference's key", () => {
    vi.stubEnv("LINK_TOKEN_SECRET", SECRET);
    const ref = anetRef(7, "k");
    const key = "ab".repeat(32);
    const token = payToken(7, ref, key);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(token).not.toContain(ref); // the reference is encoded, never the link's only check
    expect(payTokenIds(token)).toEqual({ clientId: 7, ref });
    expect(payTokenOk(token, key)).toBe(true);
    expect(payTokenOk(token, "cd".repeat(32))).toBe(false); // another key: a new key turns the link off
    expect(payTokenOk(token, null)).toBe(false); // a keyed reference never takes a link signed with the secret alone
    const old = payToken(7, ref, null);
    expect(old).not.toBe(token);
    expect(old.split(".")[1]).toBe(createHmac("sha256", SECRET).update(`pay.${old.split(".")[0]}`).digest("base64url")); // as before SEC-2
    expect(payTokenOk(old, null)).toBe(true);
    expect(payTokenOk(old, key)).toBe(false);
    expect(payTokenOk(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, key)).toBe(false);
    expect(payTokenOk(payToken(7, ref, key, "y".repeat(32)), key)).toBe(false);
    expect(payTokenIds("nope")).toBeNull();
    expect(payTokenIds(`${Buffer.from(`7.${ref}.x`).toString("base64url")}.${"A".repeat(43)}`)).toBeNull();
    expect(payTokenIds(`${Buffer.from(`0.${ref}`).toString("base64url")}.${"A".repeat(43)}`)).toBeNull();
    vi.stubEnv("LINK_TOKEN_SECRET", "short");
    expect(payTokenOk(token, key)).toBe(false);
    expect(() => payToken(7, ref, key)).toThrow("LINK_SECRET_MISSING");
  });
});

describe("the webhook signature", () => {
  const raw = '{"notificationId":"d0e8e7fe-c3e7-4add-a480-27bc5ce28e81","eventType":"net.authorize.payment.authcapture.created"}';
  test("an HMAC-SHA512 of the raw body with the Signature Key, in either case, verifies", () => {
    expect(anetSignatureOk(raw, sign(raw), KEY)).toBe(true);
    expect(anetSignatureOk(raw, sign(raw).toLowerCase(), KEY)).toBe(true);
    expect(anetSignatureOk(raw, sign(raw).replace("sha512=", "SHA512="), KEY)).toBe(true);
  });
  test("another key, another body, no header or another shape does not", () => {
    expect(anetSignatureOk(raw, sign(raw, `${KEY.slice(0, -1)}0`), KEY)).toBe(false);
    expect(anetSignatureOk(`${raw} `, sign(raw), KEY)).toBe(false);
    expect(anetSignatureOk(raw, null, KEY)).toBe(false);
    expect(anetSignatureOk(raw, sign(raw).replace("sha512=", ""), KEY)).toBe(false);
    expect(anetSignatureOk(raw, "sha512=abc", KEY)).toBe(false);
    expect(anetSignatureOk(raw, sign(raw), "")).toBe(false);
  });
});

describe("what a notification means, from its re-fetched transaction", () => {
  const authcapture = "net.authorize.payment.authcapture.created";
  test("approved and captured is paid, by its transaction id and our reference", () => {
    expect(notificationEffect(authcapture, tx())).toEqual({
      kind: "payment",
      event: { type: "succeeded", providerPaymentId: "60001", providerInvoiceId: "T0123456789ABCDEF012", amountCents: 12_500, method: "card", occurredAt: "2026-10-14T15:00:00.000Z" },
    });
    expect(notificationEffect("net.authorize.payment.capture.created", tx({ transactionStatus: "settledSuccessfully" }))).toMatchObject({ kind: "payment", event: { type: "succeeded" } });
  });
  test("held for review waits; its approval pays it; its decline fails it", () => {
    const held = tx({ responseCode: 4, transactionStatus: "FDSPendingReview" });
    expect(notificationEffect(authcapture, held)).toEqual({ kind: "none" });
    expect(notificationEffect("net.authorize.payment.fraud.held", held)).toEqual({ kind: "none" });
    expect(notificationEffect("net.authorize.payment.fraud.approved", tx({ responseCode: 4 }))).toMatchObject({ kind: "payment", event: { type: "succeeded" } });
    expect(notificationEffect("net.authorize.payment.fraud.declined", tx({ responseCode: 4, transactionStatus: "declined" }))).toMatchObject({
      kind: "payment",
      event: { type: "failed", failureCode: "ANET_DECLINED" },
    });
  });
  test("a decline or an error is a failed payment; anything without our reference is not ours", () => {
    expect(notificationEffect(authcapture, tx({ responseCode: 2, transactionStatus: "declined" }))).toMatchObject({ kind: "payment", event: { type: "failed", failureCode: "ANET_DECLINED" } });
    expect(notificationEffect(authcapture, tx({ responseCode: 3, transactionStatus: "generalError" }))).toMatchObject({ kind: "payment", event: { type: "failed", failureCode: "ANET_ERROR" } });
    // Task 101 (EN245 b): a hard decline by its response reason code (the card must be picked up, an invalid number, an expired card)
    for (const reason of [4, 6, 8, 37, 315, 317])
      expect(notificationEffect(authcapture, tx({ responseCode: 2, responseReasonCode: reason, transactionStatus: "declined" }))).toMatchObject({ event: { failureCode: "ANET_CARD_UNUSABLE" } });
    expect(notificationEffect(authcapture, tx({ responseCode: 2, responseReasonCode: 2, transactionStatus: "declined" }))).toMatchObject({ event: { failureCode: "ANET_DECLINED" } });
    expect(notificationEffect(authcapture, tx({ responseCode: 2, responseReasonCode: null, transactionStatus: "declined" }))).toMatchObject({ event: { failureCode: "ANET_DECLINED" } });
    expect(notificationEffect(authcapture, tx({ invoiceNumber: null }))).toEqual({ kind: "none" });
    expect(notificationEffect(authcapture, tx({ authAmountCents: 0 }))).toEqual({ kind: "none" });
    expect(notificationEffect(authcapture, tx({ transactionStatus: "voided" }))).toEqual({ kind: "none" });
  });
  test("a refund names the original through refTransId; a void names the voided payment", () => {
    const refund = tx({ transId: "70001", refTransId: "60001", transactionType: "refundTransaction", transactionStatus: "refundPendingSettlement", authAmountCents: 2_000, invoiceNumber: null });
    expect(notificationEffect("net.authorize.payment.refund.created", refund)).toEqual({ kind: "refund", refundId: "70001", paymentRef: "60001", cents: 2_000, at: "2026-10-14T15:00:00.000Z" });
    expect(notificationEffect("net.authorize.payment.refund.created", { ...refund, responseCode: 2 })).toEqual({ kind: "none" });
    expect(notificationEffect("net.authorize.payment.refund.created", { ...refund, refTransId: null })).toEqual({ kind: "none" });
    expect(notificationEffect("net.authorize.payment.void.created", tx({ transactionStatus: "voided" }))).toEqual({ kind: "void", paymentRef: "60001" });
    expect(notificationEffect("net.authorize.payment.void.created", tx())).toEqual({ kind: "none" });
    expect(notificationEffect("net.authorize.customer.created", tx())).toEqual({ kind: "none" });
  });
});

// Task 92-4 (C03): what the daily check applies from a transaction it found in the account's lists: money that moved only
describe("what a transaction the daily check finds means", () => {
  test("captured or settled on our reference is paid, after a held review too", () => {
    expect(reconcileEffect(tx())).toEqual(notificationEffect("net.authorize.payment.authcapture.created", tx()));
    expect(reconcileEffect(tx({ transactionStatus: "settledSuccessfully" }))).toMatchObject({ kind: "payment", event: { type: "succeeded", providerPaymentId: "60001" } });
    expect(reconcileEffect(tx({ responseCode: 4 }))).toMatchObject({ kind: "payment", event: { type: "succeeded" } });
  });
  test("a decline, an error, a held payment or one without our reference changes nothing", () => {
    expect(reconcileEffect(tx({ responseCode: 2, transactionStatus: "declined" }))).toEqual({ kind: "none" });
    expect(reconcileEffect(tx({ responseCode: 3, transactionStatus: "generalError" }))).toEqual({ kind: "none" });
    expect(reconcileEffect(tx({ responseCode: 4, transactionStatus: "FDSPendingReview" }))).toEqual({ kind: "none" });
    expect(reconcileEffect(tx({ invoiceNumber: null }))).toEqual({ kind: "none" });
  });
  test("a void names the voided payment; a refund names its original", () => {
    expect(reconcileEffect(tx({ transactionStatus: "voided" }))).toEqual({ kind: "void", paymentRef: "60001" });
    const refund = tx({ transId: "70001", refTransId: "60001", transactionType: "refundTransaction", transactionStatus: "refundSettledSuccessfully", authAmountCents: 2_000, invoiceNumber: null });
    expect(reconcileEffect(refund)).toEqual({ kind: "refund", refundId: "70001", paymentRef: "60001", cents: 2_000, at: "2026-10-14T15:00:00.000Z" });
  });
});

test("the hosted page request is in the reference's order, with no bank account, our reference, and the business's name only", () => {
  const request = hostedPageRequest(
    { loginId: "5KP3u95bQpv", transactionKey: "346HZ32z3fP4hTG2", signatureKey: KEY },
    { amountCents: 12_550, ref: "T0123456789ABCDEF012", description: "Furnace repair", email: "ana@example.test", business: "Ana's \"Heating\"", returnUrl: "https://app.example/pay/t?done=1", cancelUrl: "https://app.example/pay/t" },
  );
  const body = request.getHostedPaymentPageRequest;
  expect(Object.keys(body)).toEqual(["merchantAuthentication", "refId", "transactionRequest", "hostedPaymentSettings"]);
  expect(Object.keys(body.transactionRequest)).toEqual(["transactionType", "amount", "order", "customer"]);
  expect(body.transactionRequest).toMatchObject({ transactionType: "authCaptureTransaction", amount: "125.50", order: { invoiceNumber: "T0123456789ABCDEF012", description: "Furnace repair" }, customer: { email: "ana@example.test" } });
  const settings = Object.fromEntries(body.hostedPaymentSettings.setting.map((s) => [s.settingName, JSON.parse(s.settingValue) as Record<string, unknown>]));
  expect(settings.hostedPaymentPaymentOptions).toMatchObject({ showBankAccount: false, showCreditCard: true });
  expect(settings.hostedPaymentReturnOptions).toMatchObject({ showReceipt: true, url: "https://app.example/pay/t?done=1", cancelUrl: "https://app.example/pay/t" });
  expect(settings.hostedPaymentOrderOptions).toEqual({ show: true, merchantName: "Ana's \"Heating\"" });
  expect(JSON.stringify(request)).not.toMatch(/Trifecta|CRM|AI\b/);
});

describe("the provider and its card", () => {
  test("Authorize.net makes links and hosted invoices and refunds, and is offered to funding and credit-repair clients", () => {
    expect(CAPABILITIES.authorize_net).toMatchObject({ links: true, invoices: true, refunds: true, partialRefunds: true, recurring: false });
    expect(providerActions("authorize_net")).toEqual(["record", "refund"]);
    expect(paymentProvider("authorize_net")?.key).toBe("authorize_net");
    expect(paymentProvidersFor("funding", ["authorize_net"])).toEqual(["manual", "authorize_net"]);
  });

  type Row = { provider: string; status: string; last_error_code: string | null };
  const panel = (connections: Row[], opts: { admin?: boolean; packKey?: string } = {}) =>
    renderToStaticMarkup(ConnectionsPanel({ facts: { connections, endpoints: [], packKey: opts.packKey ?? "funding" }, clientId: 7, admin: opts.admin ?? true }));
  const card = (html: string) => {
    const start = html.search(/<h3[^>]*>Authorize\.net<\/h3>/);
    return start < 0 ? "" : html.slice(start, html.indexOf("</li>", start));
  };

  test("a funding client's owner sees the card with its three keys, the fee line, the first steps and no disputes promise", () => {
    expect(CONNECTOR_CARDS.find((c) => c.key === "authorize_net")?.hiddenForPacks).toBeUndefined();
    const html = card(panel([]));
    expect(html).toContain("Not connected");
    expect(html).toContain("Card fees are charged by Authorize.net to your merchant account. This app takes no fee.");
    expect(html).toContain("Disputes are not tracked here");
    expect(html).toContain("Authorized API IP Addresses");
    expect(html).toMatch(/<form[^>]*method="post"/);
    for (const label of ["API Login ID", "Transaction Key", "Signature Key"]) expect(html).toContain(`>${label}</label>`);
    expect(html.match(/type="password"/g)).toHaveLength(2);
    expect(html).toMatch(/<button[^>]*>Connect<\/button>/);
    expect(html).not.toMatch(/>Disconnect</);
  });

  test("connected: Disconnect for owners and admins; staff read the card in words only; a stopped key says what to do", () => {
    const connected = [{ provider: "authorize_net", status: "connected", last_error_code: null }];
    expect(card(panel(connected))).toMatch(/<button[^>]*>Disconnect<\/button>/);
    const staff = card(panel(connected, { admin: false }));
    expect(staff).toContain("Connected");
    expect(staff).not.toMatch(/<button[^>]*>(?!Details<)/);
    expect(staff).not.toContain("<input");
    expect(card(panel([{ provider: "authorize_net", status: "invalid", last_error_code: "ANET_E00007" }]))).toContain("Authorize.net no longer accepts the saved keys.");
    expect(card(panel([{ provider: "authorize_net", status: "invalid", last_error_code: "ANET_E00011" }]))).toContain("Transaction Details API");
  });

  // Task 92-4 (C03): the daily check could not switch the webhook back on: the card says so, and the connection still works
  test("a webhook the daily check could not put right says Webhook inactive and what to do; any other check failure stays Connected", () => {
    const off = card(panel([{ provider: "authorize_net", status: "connected", last_error_code: "ANET_WEBHOOK_INACTIVE" }]));
    expect(off).toContain(">Webhook inactive<");
    expect(off).toContain("payments show here up to a day late");
    expect(off).toContain("under Account, Webhooks, set the payments webhook for this app to Active, or press Connect again.");
    expect(off).toMatch(/<button[^>]*>Disconnect<\/button>/);
    const slow = card(panel([{ provider: "authorize_net", status: "connected", last_error_code: "ANET_TIMEOUT" }]));
    expect(slow).toContain(">Connected<");
    expect(slow).not.toContain("Webhook inactive");
  });
});
