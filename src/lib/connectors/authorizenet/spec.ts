// Authorize.net (engine Task 41, Ruling EN192): each client connects its own merchant account with the three values from Authorize.net's
// API Credentials and Keys page, pasted by an owner or admin (GP A1); Trifecta keeps them in Vault and takes no fee. No server imports:
// the Connections card reads this file. Facts: task-41-verify.md (checked 2026-10-14).
import type { ConnectorCard } from "@/lib/automation/catalog";

// Row 19: the API Login ID has up to 25 letters and digits (the two official pages disagree on 20 or 25: up to 25 is taken), the
// Transaction Key 16. No page gives the Signature Key's shape: letters and digits, at most 256 [A].
export const API_LOGIN_ID = /^[A-Za-z0-9]{1,25}$/;
export const TRANSACTION_KEY = /^[A-Za-z0-9]{16}$/;
export const SIGNATURE_KEY = /^[A-Za-z0-9]{1,256}$/;

// The card (CONNECTOR_CARDS). Every pack sees it: it is the card route for funding and credit-repair clients (EN178, A7). Rows 24, 27,
// 47 and 16 are the "First" line; row 31: Authorize.net sends no dispute events, so disputes are not followed here (EN192 5).
export const authorizeNetCard: ConnectorCard = {
  key: "authorize_net",
  label: "Authorize.net",
  does:
    "Takes card payments for this client's invoices and payment links on the client's own Authorize.net account, through Authorize.net's secure payment page. Disputes are not tracked here: Authorize.net does not report them, so check for them in Authorize.net.",
  outsideWait:
    "First: in Authorize.net, under Account, API Credentials and Keys, copy the API Login ID and make a Transaction Key and a Signature Key. Leave Authorized API IP Addresses off. If your account has a Transaction Details API switch, turn it on. A new Transaction Key stops the old one after 24 hours, so give it to any other tool that uses Authorize.net the same day.",
  billedBy: "Card fees are charged by Authorize.net to your merchant account. This app takes no fee.",
  afterDisconnect: "Disconnected. We deleted the saved keys. To be sure, make a new Transaction Key and Signature Key in Authorize.net.",
};

// The card's status for a connection Authorize.net stopped (the codes its API answers, verify rows 22 and 47).
export const ANET_INVALID_WORDS: Readonly<Record<string, string>> = {
  ANET_E00007: "Authorize.net no longer accepts the saved keys. Connect again with the current Transaction Key.",
  ANET_E00008: "Authorize.net says this account is not active. Fix it in Authorize.net, then connect again.",
  ANET_E00011: "Authorize.net refused to show the transactions. Turn on the Transaction Details API in Authorize.net, then connect again.",
};

// Task 92-4 (C03): the daily check found the app's webhook off or gone in the client's account and could not put it right
// (ANET_WEBHOOK_INACTIVE on a connected row). Payments still work; the daily check records what the webhook missed.
export const ANET_WEBHOOK_INACTIVE = "ANET_WEBHOOK_INACTIVE";
export const ANET_WEBHOOK_INACTIVE_STATUS = "Webhook inactive";
export const ANET_WEBHOOK_INACTIVE_WORDS =
  "Authorize.net has the webhook to this app switched off, or the app could not check it, so payments show here up to a day late, when the daily check finds them. In Authorize.net, under Account, Webhooks, set the payments webhook for this app to Active, or press Connect again.";

// The events the app's webhook in the client's account asks for (row 31): payments, refunds, voids and the review of held payments.
export const ANET_EVENTS = [
  "net.authorize.payment.authcapture.created",
  "net.authorize.payment.capture.created",
  "net.authorize.payment.priorAuthCapture.created",
  "net.authorize.payment.refund.created",
  "net.authorize.payment.void.created",
  "net.authorize.payment.fraud.approved",
  "net.authorize.payment.fraud.declined",
] as const;
