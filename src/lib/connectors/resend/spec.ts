// The client's own Resend account (engine Task 58): workflow and bulk email from the client's own domain, billed to the client by Resend
// (EN28 8: Trifecta has no shared sender and no Resend account of its own). No server imports: the Connections card reads this file.
// Facts from task-58-verify.md (checked 2026-10-13); rulings EN137 (a Full access key, its errors in words), EN138 (domain statuses in
// words, no promised time).
import type { ConnectorCard } from "@/lib/automation/catalog";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";

export const resendCard: ConnectorCard = {
  key: "resend",
  label: "Resend email",
  does: "Sends workflow and bulk email from the client's own domain through its own Resend account, shows bounces and spam reports, and brings replies into Conversations.",
  outsideWait: "First: a Resend account, an API key with Full access made there, and the DNS records shown here added at your domain host.",
  billedBy: "Emails are billed by Resend to your Resend account.",
  afterDisconnect: "Disconnected. We deleted the saved key. Delete it in Resend too.",
};

// The webhook events Trifecta asks Resend for (verify rows 26-30): what happened to each email it sent, and (Task R6d-3) each email that
// reached the client's reply subdomain.
export const RESEND_EVENTS = ["email.delivered", "email.delivery_delayed", "email.bounced", "email.complained", "email.failed", "email.suppressed", "email.received"] as const;

// EN137: adding a domain and the webhook needs a Full access key (rows 1, 3); a sending-only key answers 401 restricted_api_key, a key
// turned off or suspended 403 (row 5). Resend's own message is never shown.
export const KEY_HINT = "Make an API key with Full access in Resend and paste it here. It is kept in our vault and never shown again.";
// `code`: the call's error code (client.ts resendError: RESEND_SEND_ONLY_KEY, RESEND_KEY_OFF, else RESEND_HTTP_<status>).
export function keyWords(code: string, status: number | null): string | null {
  if (code === "RESEND_SEND_ONLY_KEY") return "This key can only send. Make a Full access key.";
  // any 403 on a key (EN137, review M2); a domain refusal (RESEND_DOMAIN_NOT_VERIFIED) has its own words where it can come
  if (code === "RESEND_KEY_OFF" || (status === 403 && code !== "RESEND_DOMAIN_NOT_VERIFIED")) return "This key is turned off in Resend.";
  if (status === 401) return "Resend did not accept this key.";
  return null;
}

// A record exactly as Resend returns it (carry 6: never assumed TXT or MX; newer domains may get CNAME records, row 10).
export type ResendRecord = { type: string; name: string; value: string; ttl: string; status: string; priority?: number };
// Task R6d-3: the reply subdomain (receiving only), whether replies are read yet, and the record to add for it. EN477 M2: `receiving` is
// null when Resend could not answer about it (a rate limit, an outage, no answer): nothing stored changes.
// EN477 M10: `code` is kept on the connected row (last_error_code) when the card must say more at rest (RESEND_REPLY_DOMAIN_REFUSED).
// EN478 R2: `exists` when the subdomain was read in the account (a refusal is then over, whatever else is kept).
export type ReplyView = { domain: string; words: string; receiving: boolean | null; records: ResendRecord[]; code?: string; exists?: boolean };
// What the card shows after Connect or Check again.
export type DomainView = { domain: string; status: string; words: string; sendable: boolean; records: ResendRecord[]; dmarc: string | null; replies: ReplyView | null };

// EN138: a domain's status in plain words; only one that can send counts as connected. partially_verified sends only when its sending
// capability is verified (row 15) [A: read as capabilities.sending = "verified"]. No verification time is promised (row 18).
const WAITING = "Waiting for your DNS records";
const NOT_FOUND = "Resend could not find the records; check them and press Check again";
// R6d-3c fold EN487 F7: Check again kept a connected client on a pending read (C243): Resend is checking again, so the domain's own words
// (waiting for the records) would contradict the card's Connected
export const RECHECKING = "Resend is checking the records again; the connection stays as it was meanwhile";
export function domainState(domain: { status: string; capabilities?: unknown }): { sendable: boolean; words: string } {
  switch (domain.status) {
    case "not_started":
    case "pending":
      return { sendable: false, words: WAITING };
    case "verified":
      return { sendable: true, words: "Verified" };
    case "partially_verified": {
      const sending = (domain.capabilities as { sending?: unknown } | undefined)?.sending;
      return sending === "verified" ? { sendable: true, words: "Verified for sending" } : { sendable: false, words: "Almost there: some records are not found yet" };
    }
    case "failed":
    case "partially_failed":
      return { sendable: false, words: NOT_FOUND };
    case "temporary_failure":
      return { sendable: false, words: "Resend could not check right now; press Check again later" };
    default:
      return { sendable: false, words: `Resend says: ${domain.status.replace(/_/g, " ")}` };
  }
}
// Task R6d-3: replies come to a subdomain of the sending domain, so the domain's own mail (its MX, if it has one) is never touched; Resend
// receives any address there once its MX record is found (Resend's receiving docs: "create a subdomain ... and add the MX record there").
export const replyDomainOf = (domain: string) => `reply.${domain.toLowerCase()}`;
// Its status in words: only verified receives [A: a receiving-only domain is verified when its MX record is found]. EN478 R2: pending (a
// verify marks a domain pending while Resend checks, task-58-verify.md row 13) and temporary_failure (Resend could not check) say nothing
// lasting: receiving null keeps what is stored; so does a status we do not know (EN483 M-c). not_started and failed are off.
export function replyState(domain: { status: string }): { receiving: boolean | null; words: string } {
  switch (domain.status) {
    case "verified":
      return { receiving: true, words: "Replies arrive in Conversations" };
    case "pending":
      return { receiving: null, words: "Waiting for your DNS record" };
    case "not_started":
      return { receiving: false, words: "Waiting for your DNS record" };
    case "failed":
    case "partially_failed":
      return { receiving: false, words: "Resend could not find the record; check it and press Check again" };
    case "temporary_failure":
      return { receiving: null, words: "Resend could not check right now; press Check again later" };
    default: // EN483 M-c: a status we do not know says nothing lasting: keep what is stored
      return { receiving: null, words: `Resend says: ${domain.status.replace(/_/g, " ")}` };
  }
}
export const REPLIES_UNREACHED = "Resend could not be reached about replies just now, so nothing changed for them. Press Check again later.";
// EN477 M10: Resend refused to add the subdomain for good (a 4xx: an account at its plan's domain limit, or the name held by another Resend
// account [A: Resend names neither case in its error]), or (EN478 R5) the account already has it, not for receiving: no record to add.
// EN478 R6: the step to remove a domain is said for the domain-limit case only.
export const RESEND_REPLY_DOMAIN_REFUSED = "RESEND_REPLY_DOMAIN_REFUSED";
export const REPLIES_REFUSED =
  "Resend did not set this subdomain up for replies: the account may be at its plan's domain limit, another Resend account may hold the name, or this account may use it for sending. If the account is at its domain limit, remove a domain you no longer use in Resend, then press Check again.";
// EN477 I1: another client sends from the same domain and reads its replies (one client per reply domain); this one keeps sending, with no
// reply address, so replies go to its From address. The code on the connected row (last_error_code), the words on the card.
export const RESEND_REPLIES_ELSEWHERE = "RESEND_REPLIES_ELSEWHERE";
// Task R6f-3 (M2): the daily re-check found the record for replies gone. With the two codes above, the write that drops receiving with it
// marks replies that went off on their own (connections.replies_off_at: the owners' alert and the Health problem), never a person's own
// Connect. The poll's outcome (engine_poll_done) then clears it; the card's words are the default ones either way.
export const RESEND_REPLY_RECORD_GONE = "RESEND_REPLY_RECORD_GONE";
// EN478 R6: in a business owner's words, naming no other client
const ELSEWHERE_LINE =
  "Replies to this domain are read in another business's account in your agency, which sends from the same domain. This business's email goes out with no reply address, so replies go to its From address.";
export const REPLIES_ELSEWHERE = `${ELSEWHERE_LINE} To read replies here, connect a sending domain only this business uses.`;
// The card at rest (connections-panel.tsx), from connections.scopes and the replies code
export function repliesLine(connection: { scopes?: string[] | null; last_error_code?: string | null }): string {
  if (connection.scopes?.includes("receiving")) return "Replies to this business's email arrive in Conversations.";
  if (connection.last_error_code === RESEND_REPLIES_ELSEWHERE) return ELSEWHERE_LINE;
  if (connection.last_error_code === RESEND_REPLY_DOMAIN_REFUSED) {
    return "Replies are not read yet: Resend did not set the reply subdomain up (the account may be at its plan's domain limit, another Resend account may hold the name, or this account may use it for sending). If the account is at its domain limit, remove a domain you no longer use in Resend, then press Check again.";
  }
  return "Replies are not read yet. Press Check again to see the record for replies to add at your domain host.";
}

// A record's own status: only not_started is documented (row 16); the others we know are mapped, any other word is shown as it is.
export const RECORD_STATUS_WORDS: Readonly<Record<string, string>> = { not_started: "Not found yet", pending: "Checking", verified: "Found", failed: "Not found" };

// A connection Resend stopped, in words for the card.
export const RESEND_INVALID_WORDS: Readonly<Record<string, string>> = {
  RESEND_HTTP_401: "Resend did not accept the saved key. Connect again with a Full access key.",
  RESEND_HTTP_403: "Resend refused the saved key. Connect again with a Full access key.",
  RESEND_SEND_ONLY_KEY: "The saved key can only send. Connect again with a Full access key.",
  RESEND_KEY_OFF: "Resend turned the saved key off. Connect again with a new Full access key.",
  RESEND_DOMAIN_NOT_VERIFIED: "Resend says this domain is not verified. Press Check again.",
  RESEND_NOT_CONNECTED: "Connect Resend again.",
};

// The email senders the client can choose (setEmailProvider, the Sending rules select): Gmail when Google is connected with Gmail allowed
// and its address known (EN96), Resend when its domain is verified (connected). Microsoft joins with Task 53.
type ConnectionRow = { provider: string; status: string; scopes?: string[] | null; account_ref?: string | null };
export function emailSenderChoices(connections: ConnectionRow[]): { provider: string; line: string }[] {
  const live = (provider: string) => connections.find((c) => c.provider === provider && c.status === "connected");
  const google = live("google");
  const resend = live("resend");
  return [
    ...(google?.account_ref && google.scopes?.includes(GOOGLE_SCOPES.gmail) ? [{ provider: "gmail", line: emailProviderLine("gmail", google.account_ref) }] : []),
    ...(resend?.account_ref ? [{ provider: "resend", line: emailProviderLine("resend", resend.account_ref) }] : []),
  ];
}

// The "Send email through" select (Sending rules): each connected account and its daily limit, sourced and dated (carry 12).
export const EMAIL_PROVIDER_WORDS: Readonly<Record<string, string>> = { gmail: "Gmail", microsoft: "Microsoft 365", resend: "Resend" };
export function emailProviderLine(provider: string, from: string | null): string {
  if (provider === "gmail")
    return "Gmail: from your mailbox, up to about 2,000 emails a day (500 on a trial). Google's limit, checked 2026-10-13";
  if (provider === "microsoft")
    return "Microsoft 365: from your mailbox, up to about 10,000 recipients a day and 30 emails a minute. Microsoft's limit, checked 2026-10-13";
  if (provider === "resend") return `Resend: from ${from ? from.slice(from.lastIndexOf("@") + 1) : "your domain"}, for workflows and bulk mail`;
  return provider;
}
