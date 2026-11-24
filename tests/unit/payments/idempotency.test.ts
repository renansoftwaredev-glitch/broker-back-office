// Task AIO-1 Part A, B9 (EN1000): every call that moves money at a payment provider carries an idempotency key tied to its invoice or
// payment row (or the one step that makes it), and every outbound send has a claim, so a repeated execution charges or sends once. The
// lists below are the review: a new Stripe write, an Authorize.net transaction or a new send site fails here until it is listed with how
// it is made once.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REASON_TEXT } from "@/lib/automation/describe";
import { ProviderError } from "@/lib/automation/errors";
import { paymentRefundKey, refundFailure } from "@/lib/automation/executors";

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
const SRC = sources("src").map((file) => ({ file: file.replaceAll("\\", "/"), text: readFileSync(file, "utf8") }));
const text = (file: string) => SRC.find((s) => s.file === file)!.text;

// The argument text of each call that `pattern` starts (the pattern ends at the opening parenthesis), by matching the parentheses
function callsOf(source: string, pattern: RegExp): { at: string; args: string }[] {
  const out: { at: string; args: string }[] = [];
  for (const m of source.matchAll(new RegExp(pattern.source, "g"))) {
    let depth = 0;
    let at = m.index + m[0].length - 1;
    const start = at;
    for (; at < source.length; at++) {
      if (source[at] === "(") depth++;
      else if (source[at] === ")" && --depth === 0) break;
    }
    out.push({ at: m[0], args: source.slice(start + 1, at) });
  }
  return out;
}

// ---------------------------------------------------------------- charges

// AIO-1 fix round 1 (security L3): every Stripe resource that can charge, pay out, bill or change a customer, and any method on it but a
// read (retrieve, list, search) or a list's own (an array of products or accounts is not Stripe)
const STRIPE_RESOURCES = ["paymentIntents", "charges", "refunds", "transfers", "payouts", "topups", "invoices", "invoiceItems", "customers", "paymentLinks",
  "subscriptions", "subscriptionItems", "subscriptionSchedules", "setupIntents", "paymentMethods", "creditNotes", "checkout\\s*\\.\\s*sessions",
  "billingPortal\\s*\\.\\s*sessions", "prices", "products", "coupons", "promotionCodes", "quotes", "applicationFees", "accounts", "accountLinks", "disputes"];
const NOT_WRITES = ["retrieve", "list", "search", "listLineItems", "filter", "includes", "keys", "map", "find", "some", "every", "forEach", "slice", "length", "at", "join"];
const STRIPE_WRITE = new RegExp(String.raw`\.(?:${STRIPE_RESOURCES.join("|")})\s*\.\s*(?!(?:${NOT_WRITES.join("|")})\b)\w+\s*\(`);
const STRIPE_FILES = ["src/lib/connectors/stripe/platform.ts", "src/lib/payments/providers/stripe.ts"];
// the Stripe writes that carry no key, and why each is still made once
const STRIPE_NO_KEY: Record<string, string> = {
  "src/lib/payments/providers/stripe.ts .paymentLinks.update(": "deactivateLink: active false is the same however often it is sent; it moves no money",
  "src/lib/payments/providers/stripe.ts .subscriptions.cancel(": "a DELETE, which Stripe takes no key on; a second cancel of a canceled subscription is refused",
};

describe("B9: charges", () => {
  it("only the two Stripe files write to Stripe, anywhere in src", () => {
    expect(SRC.filter((s) => STRIPE_WRITE.test(s.text)).map((s) => s.file).sort()).toEqual(STRIPE_FILES);
  });
  it("every Stripe write carries an idempotency key, but the two listed", () => {
    const writes = STRIPE_FILES.flatMap((file) =>
      callsOf(text(file), STRIPE_WRITE).map((c) => ({ ...c, where: `${file} ${c.at.replace(/^\.\w+/, (w) => w)}` })),
    );
    expect(writes.length).toBeGreaterThanOrEqual(12);
    const keyless = writes.filter((c) => !/idempotencyKey/.test(c.args) && !/\boptions\(/.test(c.args)).map((c) => `${c.where.split(" ")[0]} ${c.at.replace(/^.*?(\.\w+\.\w+\()$/, "$1")}`);
    expect([...new Set(keyless)].sort()).toEqual(Object.keys(STRIPE_NO_KEY).sort());
  });

  it("each key names its row: the invoice, the payment, the booking, the request or the proposal", () => {
    // the provider adds a suffix to the key it is given (`${key}:link`, `${key}:refund`, `${key}:pay`); the callers give these
    expect(text("src/lib/payments/send.ts")).toMatch(/provider\.createInvoice!\([\s\S]{0,400}`invoice:\$\{invoice\.client_id\}:\$\{invoice\.id\}`/);
    expect(text("src/lib/actions/payments.ts")).toMatch(/`pay-request:\$\{to\.clientId\}:\$\{data\.request_id\}:\$\{data\.amount\}`/);
    expect(text("src/lib/booking/pay.ts")).toMatch(/`booking-refund:\$\{row\.client_id\}:\$\{row\.payment_id\}`/);
    expect(text("src/lib/actions/payments.ts")).toMatch(/cancelAtProvider\([^)]*`subscription:\$\{row\.client_id\}:\$\{row\.id\}:\$\{data\.when\}`/);
    expect(text("src/lib/connectors/stripe/platform.ts")).toMatch(/`proposal:\$\{proposalId\}:v\$\{version\}:\$\{cents\}:link`/);
    // a workflow's refund: the payment row's and the amount's key, so two runs refunding one payment's remainder make one refund
    expect(text("src/lib/automation/executors.ts")).toMatch(/provider\.refund\(payContext\(ctx\), payment\.provider_payment_id, cents, paymentRefundKey\(ctx\.run\.client_id, payment\.id, cents\)\)/);
    expect(paymentRefundKey(7, 41, 5_000)).toBe("payment-refund:7:41:5000");
    expect(paymentRefundKey(7, 41, 5_000)).toBe(paymentRefundKey(7, 41, 5_000));
    expect(paymentRefundKey(7, 42, 5_000)).not.toBe(paymentRefundKey(7, 41, 5_000));
    // a workflow's "Try the payment again" and its pay link: the step's key (one per try: a later try is a new charge attempt, and Stripe
    // pays an invoice once at most, so a second run's try on a paid invoice is refused); the step key is the run's and its step's
    expect(text("src/lib/automation/executors.ts")).toMatch(/provider\.retryCharge\(payContext\(ctx\), invoice\.provider_invoice_id, key\)/);
  });

  // AIO-1 fix round 1 (security L2): the payment's key makes a refused refund answer the same way for a day, so the step says to check and
  // refund by hand; an unknown Authorize.net outcome says so too
  it("a refund Stripe refused, or one whose outcome is unknown, tells the owner to check the payment and refund it by hand", () => {
    for (const status of [400, 402, 404]) expect(refundFailure(new ProviderError(`STRIPE_HTTP_${status}`, status, true, null))).toMatchObject({ code: "REFUND_REFUSED", status });
    for (const status of [408, 409, 423, 429, 500]) expect(refundFailure(new ProviderError(`STRIPE_HTTP_${status}`, status, true, null))).toMatchObject({ code: `STRIPE_HTTP_${status}` });
    const unknown = new ProviderError("ANET_OUTCOME_UNKNOWN", null, true, null);
    expect(refundFailure(unknown)).toBe(unknown);
    expect(REASON_TEXT.REFUND_REFUSED).toMatch(/trying again within a day gets the same answer; check the payment in Stripe and refund it there by hand/);
    expect(REASON_TEXT.ANET_OUTCOME_UNKNOWN).toMatch(/check the payment in Authorize\.net and refund it there by hand if it is still owed$/);
  });

  it("Authorize.net moves money only inside refundOnce, after its claim (provider_request_begin: first execution wins)", () => {
    const anet = text("src/lib/payments/providers/authorizenet.ts");
    const transactions = [...anet.matchAll(/anetRequest\("createTransactionRequest"/g)].map((m) => m.index);
    expect(transactions).toHaveLength(2); // the void and the refund
    const begin = anet.indexOf('rpc("provider_request_begin"');
    const once = anet.indexOf("async function refundOnce(");
    expect(begin).toBeGreaterThan(once);
    for (const at of transactions) expect(at).toBeGreaterThan(begin);
    // a sale is the customer's own, on Authorize.net's hosted page, under the invoice's reference (refId and invoiceNumber)
    expect(anet).toMatch(/refId: page\.ref,\s*transactionRequest: \{\s*transactionType: "authCaptureTransaction"/);
    expect(anet).toMatch(/order: \{ invoiceNumber: page\.ref/);
  });
});

// ---------------------------------------------------------------- sends

const SEND = /\.send\(\{|\bsendFromMailbox\(|\.sendSms\(/;
// every file that sends a text or an email, and the claim that makes each send once (the first execution wins)
const CLAIMS: Record<string, string> = {
  "src/lib/automation/one-off.ts": "message_begin by the message's request id (one row a request id); Resend's key trifecta-message-<request id>",
  "src/lib/automation/step.ts": "engine_begin by the run step's key (at_most_once or the provider's key, spec 4.3); Resend's key trifecta-step-<step key>",
  "src/lib/automation/executors.ts": "the team email: engine_begin's checked addresses under the step's key; sent marks the step done",
  "src/lib/automation/run.ts": "engine_alert_sent and engine_busy_alert_sent claim the alert before it goes, so two ticks send it once",
  "src/lib/automation/staff-alerts.ts": "the staff alert job's claim (one job a change and person); Resend's key staff-alert-<job id>",
  "src/lib/actions/my-alerts.ts": "staff_cell_code_make makes the message row, staff_message_done closes it; never sent twice (at most once)",
  "src/lib/connectors/sms-inbound.ts": "the opt-out confirmation, after the inbound text is stored once (a repeated webhook is a duplicate, 23505)",
  "src/lib/connectors/ghl-sms/sms.ts": "the GoHighLevel sender itself (called by the senders above under their claims)",
  "src/lib/outreach/answers.ts": "the outreach answer's gate (message_id) claims the send; the mailbox sender sends once under it",
  "src/lib/outreach/mailboxes.ts": "sendFromMailbox itself (called by step.ts and answers.ts under their claims)",
  "src/lib/partners/mail.ts": "a sign-in link (one new one-time token a request) and a referral's emails (after the referral row is made once)",
  "src/lib/results/email.ts": "the monthly results row's claim (results-emails) and results_email_gate; Resend's key results:<client>:<owner>:<month>",
  "src/lib/signing/mail.ts": "the signing email's begin (one row a request and signer), which the send closes",
};

describe("B9: sends", () => {
  it("every file that sends a text or an email is listed with its claim", () => {
    const senders = SRC.filter((s) => SEND.test(s.text)).map((s) => s.file).sort();
    expect(senders).toEqual(Object.keys(CLAIMS).sort());
  });
  it("the claims are in the code", () => {
    expect(text("src/lib/automation/one-off.ts")).toMatch(/message_begin/);
    expect(text("src/lib/automation/one-off.ts")).toMatch(/idempotencyKey: `trifecta-message-\$\{message\.requestId\}`/);
    expect(text("src/lib/automation/step.ts")).toMatch(/idempotencyKey = `trifecta-step-\$\{stepKey\(ctx\.run\)/);
    expect(text("src/lib/automation/run.ts")).toMatch(/engine_alert_sent/);
    expect(text("src/lib/automation/run.ts")).toMatch(/engine_busy_alert_sent/);
    expect(text("src/lib/automation/staff-alerts.ts")).toMatch(/idempotencyKey: `staff-alert-\$\{job\.job_id\}`/);
    expect(text("src/lib/actions/my-alerts.ts")).toMatch(/staff_cell_code_make[\s\S]*staff_message_done/);
    expect(text("src/lib/connectors/sms-inbound.ts")).toMatch(/23505"\) return "duplicate"/);
    expect(text("src/lib/results/email.ts")).toMatch(/idempotencyKey: `results:\$\{client\.id\}:\$\{userId\}:\$\{m\}`/);
    expect(text("src/lib/outreach/answers.ts")).toMatch(/const messageId = gate\.message_id!/);
  });
});
