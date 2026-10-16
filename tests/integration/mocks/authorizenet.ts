// A stand-in for the parts of Authorize.net the app uses (engine Task 41), so that no request goes to Authorize.net. The app reads
// AUTHORIZENET_BASE_URL at call time and puts Authorize.net's own paths after it (src/lib/payments/providers/authorizenet.ts). Shapes
// as task-41-verify.md records them:
//   POST /xml/v1/request.api   the JSON API: one root element (authenticateTestRequest, getUnsettledTransactionListRequest,
//                              getHostedPaymentPageRequest, getTransactionDetailsRequest, createTransactionRequest for a void or a
//                              refund; Task 92-4: getSettledBatchListRequest and getTransactionListRequest, paged as the unsettled list),
//                              merchantAuthentication first; every answer is HTTP 200 with messages.resultCode Ok or Error and
//                              starts with a byte-order mark, as Authorize.net's does
//   GET|POST /rest/v1/webhooks, PUT|DELETE /rest/v1/webhooks/{id}   the webhook REST API, HTTP Basic with the Login ID and Transaction Key
//   POST /payment/payment      the hosted payment form (the customer's browser posts `token`): a page that says which token it got
// Wrong keys answer E00007; an account with the Transaction Details API off answers E00011 to the reporting calls (rows 22, 47). A void
// works before settlement and voids the whole transaction; a refund needs the settled transaction, its last four digits and XXXX, and
// stops at the amount (rows 39-43). `pay` stands in for a customer paying on the hosted page; `notify` signs a notification the way the
// app checks it (row 30). Integration tests: port 0; E2E: a fixed port the app was started with. Every body is read whole, at most 64 KB.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type MockTx = {
  transId: string;
  refTransId?: string;
  transactionType: "authCaptureTransaction" | "refundTransaction";
  transactionStatus: string;
  responseCode: number;
  authAmount: number; // dollars, as the API sends it
  invoiceNumber?: string;
  cardNumber?: string; // masked: XXXX1111
  submitTimeUTC: string;
  batchId?: string; // Task 92-4: settled in this batch; none while unsettled
};
export type MockBatch = { batchId: string; settlementTimeUTC: string };
export type MockWebhook = { webhookId: string; name: string; url: string; eventTypes: string[]; status: string };
export type MockAnetAccount = {
  loginId: string;
  transactionKey: string;
  signatureKey: string;
  details: boolean; // the Transaction Details API switch
  webhooks: MockWebhook[];
  transactions: Map<string, MockTx>;
  batches: MockBatch[];
};
export type MockRequest = { method: string; path: string; root: string | null; loginId: string | null; body: unknown };

export type AnetMock = {
  url: string;
  accounts: Map<string, MockAnetAccount>;
  addAccount(options?: Partial<Pick<MockAnetAccount, "details">>): MockAnetAccount;
  /** The next API answers instead of the real one, in order: an HTTP status (and body), "lose" (do it, then answer 500) or "pass". */
  failNext: ({ status: number; body?: unknown } | "lose" | "pass")[];
  /** Task 92-4 fix round 2: the next API request with this root element is answered `ms` late (once each). */
  delays: { root: string; ms: number }[];
  /** The next REST answers instead of the real one, in order. */
  failRest: { status: number; body?: unknown }[];
  requests: MockRequest[];
  /** Form tokens made, with the request that made each; and the tokens the hosted form was posted. */
  tokens: Map<string, { loginId: string; body: Record<string, unknown> }>;
  formPosts: string[];
  /** A customer paid `cents` on the hosted page for our reference: the transaction, as Authorize.net then holds it. */
  pay(account: MockAnetAccount, ref: string, cents: number, over?: Partial<MockTx>): MockTx;
  /** A notification for `transId`, signed with the account's Signature Key (or `key`): its raw body and headers. */
  notify(account: MockAnetAccount, eventType: string, transId: string, opts?: { notificationId?: string; key?: string }): { raw: string; headers: Record<string, string> };
  /** Task 92-4: the unsettled transactions settled in one new batch at `at` (captured ones settled, refunds settled, voids stay void). */
  settle(account: MockAnetAccount, at?: Date): MockBatch;
  close(): Promise<void>;
};

const BOM = "﻿";
const ok = (extra: Record<string, unknown> = {}) => ({ ...extra, messages: { resultCode: "Ok", message: [{ code: "I00001", text: "Successful." }] } });
const error = (code: string, text: string, extra: Record<string, unknown> = {}) => ({ ...extra, messages: { resultCode: "Error", message: [{ code, text }] } });
const txError = (errorCode: string, errorText: string) =>
  error("E00027", "The transaction was unsuccessful.", { transactionResponse: { responseCode: "3", errors: [{ errorCode, errorText }] } });

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 65_536) break; // the app never sends more; a bound all the same
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}
const parse = (raw: string): unknown => {
  try {
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
};
const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export async function startAnetMock({ port = 0 }: { port?: number } = {}): Promise<AnetMock> {
  const holder: { server?: Server } = {};
  let nextTrans = 60_000_000 + Math.floor(Math.random() * 1_000_000);
  const mock: AnetMock = {
    url: "",
    accounts: new Map(),
    addAccount({ details = true } = {}) {
      const account: MockAnetAccount = {
        loginId: `L${randomBytes(5).toString("hex")}`,
        transactionKey: randomBytes(8).toString("hex").toUpperCase(),
        signatureKey: randomBytes(64).toString("hex").toUpperCase(),
        details,
        webhooks: [],
        transactions: new Map(),
        batches: [],
      };
      mock.accounts.set(account.loginId, account);
      return account;
    },
    failNext: [],
    delays: [],
    failRest: [],
    requests: [],
    tokens: new Map(),
    formPosts: [],
    pay(account, ref, cents, over = {}) {
      const tx: MockTx = {
        transId: String(nextTrans++),
        transactionType: "authCaptureTransaction",
        transactionStatus: "capturedPendingSettlement",
        responseCode: 1,
        authAmount: cents / 100,
        invoiceNumber: ref,
        cardNumber: "XXXX1111",
        submitTimeUTC: new Date().toISOString(),
        ...over,
      };
      account.transactions.set(tx.transId, tx);
      return tx;
    },
    notify(account, eventType, transId, { notificationId = randomUUID(), key } = {}) {
      const tx = account.transactions.get(transId);
      const raw = JSON.stringify({
        notificationId,
        eventType,
        eventDate: new Date().toISOString(),
        webhookId: account.webhooks[0]?.webhookId ?? randomUUID(),
        payload: { responseCode: tx?.responseCode ?? 1, authCode: "ABC123", avsResponse: "Y", authAmount: tx?.authAmount ?? 1, entityName: "transaction", id: transId },
      });
      const signature = createHmac("sha512", key ?? account.signatureKey).update(raw).digest("hex").toUpperCase();
      return { raw, headers: { "content-type": "application/json", "x-anet-signature": `sha512=${signature}` } };
    },
    settle(account, at = new Date()) {
      const batch: MockBatch = { batchId: String(nextTrans++), settlementTimeUTC: at.toISOString() };
      account.batches.push(batch);
      for (const tx of account.transactions.values()) {
        if (tx.batchId) continue;
        tx.batchId = batch.batchId;
        if (tx.transactionStatus === "capturedPendingSettlement") tx.transactionStatus = "settledSuccessfully";
        if (tx.transactionStatus === "refundPendingSettlement") tx.transactionStatus = "refundSettledSuccessfully";
      }
      return batch;
    },
    close: () => new Promise((resolve, reject) => holder.server!.close((e) => (e ? reject(e) : resolve()))),
  };
  // a list's page as the reporting API answers it: oldest first, `paging.limit` per page from `paging.offset` (1 is the first page)
  const page = (txs: MockTx[], req: Record<string, unknown>) => {
    const paging = record(req.paging);
    const limit = Number(paging.limit ?? 1000);
    const offset = Number(paging.offset ?? 1);
    const sorted = [...txs].sort((a, b) => a.submitTimeUTC.localeCompare(b.submitTimeUTC));
    const transactions = sorted.slice((offset - 1) * limit, offset * limit).map((tx) => ({
      transId: tx.transId,
      submitTimeUTC: tx.submitTimeUTC,
      transactionStatus: tx.transactionStatus,
      ...(tx.invoiceNumber && { invoiceNumber: tx.invoiceNumber }),
      accountType: "Visa",
      accountNumber: tx.cardNumber ?? "XXXX1111",
      settleAmount: tx.authAmount,
    }));
    return ok({ ...(transactions.length > 0 && { transactions }), totalNumInResultSet: sorted.length });
  };

  const send = (response: ServerResponse, status: number, body: unknown, bom = true) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    response.end(body === undefined ? "" : `${bom ? BOM : ""}${JSON.stringify(body)}`);
  };

  // the JSON API: the answer for one request, or the effect of a void or refund
  function api(body: unknown): unknown {
    const [root, inner] = Object.entries(record(body))[0] ?? [null, null];
    const req = record(inner);
    const auth = record(req.merchantAuthentication);
    const account = mock.accounts.get(String(auth.name));
    if (!root) return error("E00003", "The request is not valid.");
    if (Object.keys(req)[0] !== "merchantAuthentication") return error("E00003", "The element order is invalid.");
    if (!account || account.transactionKey !== auth.transactionKey) return error("E00007", "User authentication failed due to invalid authentication values.");
    switch (root) {
      case "authenticateTestRequest":
        return ok();
      case "getUnsettledTransactionListRequest":
        if (!account.details) return error("E00011", "Access denied. You do not have permissions to call the Transaction Details API.");
        return page([...account.transactions.values()].filter((tx) => !tx.batchId), req);
      case "getSettledBatchListRequest": {
        if (!account.details) return error("E00011", "Access denied. You do not have permissions to call the Transaction Details API.");
        const first = Date.parse(String(req.firstSettlementDate));
        const last = Date.parse(String(req.lastSettlementDate));
        if (!(last - first <= 31 * 86_400_000)) return error("E00003", "The date range cannot exceed 31 days.");
        const batchList = account.batches.filter((b) => Date.parse(b.settlementTimeUTC) >= first && Date.parse(b.settlementTimeUTC) <= last);
        return ok(batchList.length > 0 ? { batchList: batchList.map((b) => ({ ...b, settlementState: "settledSuccessfully" })) } : {});
      }
      case "getTransactionListRequest":
        if (!account.details) return error("E00011", "Access denied. You do not have permissions to call the Transaction Details API.");
        return page([...account.transactions.values()].filter((tx) => tx.batchId === String(req.batchId)), req);
      case "getHostedPaymentPageRequest": {
        const token = randomBytes(48).toString("base64");
        mock.tokens.set(token, { loginId: account.loginId, body: req });
        return ok({ token });
      }
      case "getTransactionDetailsRequest": {
        if (!account.details) return error("E00011", "Access denied. You do not have permissions to call the Transaction Details API.");
        const tx = account.transactions.get(String(req.transId));
        if (!tx) return error("E00040", "The record cannot be found.");
        return ok({
          transaction: {
            transId: tx.transId,
            ...(tx.refTransId && { refTransId: tx.refTransId }),
            submitTimeUTC: tx.submitTimeUTC,
            transactionType: tx.transactionType,
            transactionStatus: tx.transactionStatus,
            responseCode: tx.responseCode,
            authAmount: tx.authAmount,
            settleAmount: tx.authAmount,
            ...(tx.invoiceNumber && { order: { invoiceNumber: tx.invoiceNumber, description: "x" } }),
            ...(tx.cardNumber && { payment: { creditCard: { cardNumber: tx.cardNumber, expirationDate: "XXXX", cardType: "Visa" } } }),
          },
        });
      }
      case "createTransactionRequest": {
        const t = record(req.transactionRequest);
        const original = account.transactions.get(String(t.refTransId));
        if (t.transactionType === "voidTransaction") {
          if (!original || !["capturedPendingSettlement", "FDSPendingReview"].includes(original.transactionStatus)) return txError("16", "The transaction cannot be found.");
          original.transactionStatus = "voided";
          return ok({ transactionResponse: { responseCode: "1", transId: original.transId, refTransID: original.transId } });
        }
        if (t.transactionType === "refundTransaction") {
          const card = record(record(t.payment).creditCard);
          const amount = Number(t.amount);
          if (!original || original.transactionStatus !== "settledSuccessfully") return txError("54", "The referenced transaction does not meet the criteria for issuing a credit.");
          if (card.cardNumber !== original.cardNumber?.slice(-4) || card.expirationDate !== "XXXX") return txError("6", "The credit card number is invalid.");
          const refunded = [...account.transactions.values()].filter((x) => x.refTransId === original.transId).reduce((sum, x) => sum + x.authAmount, 0);
          if (!(amount > 0) || Math.round((refunded + amount) * 100) > Math.round(original.authAmount * 100)) return txError("55", "The sum of credits against the referenced transaction would exceed the original debit amount.");
          const refund: MockTx = {
            transId: String(nextTrans++),
            refTransId: original.transId,
            transactionType: "refundTransaction",
            transactionStatus: "refundPendingSettlement",
            responseCode: 1,
            authAmount: amount,
            cardNumber: original.cardNumber,
            submitTimeUTC: new Date().toISOString(),
          };
          account.transactions.set(refund.transId, refund);
          return ok({ transactionResponse: { responseCode: "1", transId: refund.transId, refTransID: original.transId } });
        }
        return error("E00003", "The transaction type is not valid.");
      }
      default:
        return error("E00003", "The request is not valid.");
    }
  }

  function rest(method: string, path: string, authHeader: string | undefined, body: unknown): { status: number; body?: unknown } {
    const [loginId, key] = Buffer.from((authHeader ?? "").replace(/^Basic /, ""), "base64").toString("utf8").split(":");
    const account = mock.accounts.get(loginId ?? "");
    if (!account || account.transactionKey !== key) return { status: 401, body: { status: 401, reason: "AUTHENTICATION_ERROR" } };
    const one = /^\/rest\/v1\/webhooks\/([A-Za-z0-9-]+)$/.exec(path);
    if (path === "/rest/v1/webhooks" && method === "GET") return { status: 200, body: account.webhooks };
    if (path === "/rest/v1/webhooks" && method === "POST") {
      const b = record(body);
      const webhook: MockWebhook = { webhookId: randomUUID(), name: String(b.name), url: String(b.url), eventTypes: (b.eventTypes as string[]) ?? [], status: String(b.status ?? "active") };
      account.webhooks.push(webhook);
      return { status: 200, body: webhook };
    }
    const found = one ? account.webhooks.find((w) => w.webhookId === one[1]) : undefined;
    if (one && !found) return { status: 404, body: { status: 404, reason: "NOT_FOUND" } };
    if (found && method === "PUT") {
      Object.assign(found, record(body));
      return { status: 200, body: found };
    }
    if (found && method === "DELETE") {
      account.webhooks.splice(account.webhooks.indexOf(found), 1);
      return { status: 200 };
    }
    return { status: 404, body: { status: 404, reason: "NOT_FOUND" } };
  }

  const server = createServer(async (request, response) => {
    const method = request.method ?? "GET";
    const path = new URL(request.url ?? "/", "http://mock").pathname;
    const raw = await readBody(request);
    if (path === "/payment/payment" && method === "POST") {
      const token = new URLSearchParams(raw).get("token") ?? "";
      mock.formPosts.push(token);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><html lang="en"><head><title>Payment form</title></head><body><main><h1>Payment form</h1><p>${mock.tokens.has(token) ? "Form token accepted" : "Form token not valid"}</p></main></body></html>`);
      return;
    }
    const body = parse(raw);
    if (path === "/xml/v1/request.api" && method === "POST") {
      const [root, inner] = Object.entries(record(body))[0] ?? [null, null];
      mock.requests.push({ method, path, root, loginId: (record(record(inner).merchantAuthentication).name as string) ?? null, body });
      const late = mock.delays.findIndex((d) => d.root === root);
      if (late >= 0) await new Promise((resolve) => setTimeout(resolve, mock.delays.splice(late, 1)[0]!.ms));
      const fail = mock.failNext.shift();
      if (fail && fail !== "lose" && fail !== "pass") return send(response, fail.status, fail.body);
      const answer = api(body);
      if (fail === "lose") return send(response, 500, undefined);
      return send(response, 200, answer);
    }
    if (path.startsWith("/rest/v1/webhooks")) {
      mock.requests.push({ method, path, root: null, loginId: null, body });
      const fail = mock.failRest.shift();
      const answer = fail ?? rest(method, path, request.headers.authorization, body);
      return send(response, answer.status, answer.body, false);
    }
    send(response, 404, { error: "not found" }, false);
  });
  holder.server = server;
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return mock;
}
