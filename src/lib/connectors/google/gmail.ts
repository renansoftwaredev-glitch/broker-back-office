// Email through the client's own Gmail (engine Task 21), as https://developers.google.com/workspace/gmail/api/guides/sending describes
// it (task-21-verify.md rows 1-2): POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send with {"raw": <the whole RFC 2822
// message, base64url>} and the client's access token (scope gmail.send). From is the Google account saved when the owner connected
// (EN96: gmail.send cannot read the profile or the send-as aliases). "Sent" means Gmail accepted it (row 33): a bounce comes back to the
// connected inbox, which this app cannot read. A failure is a ProviderError with a code; Google's own words, the addresses and the token
// never go into an error or a log (carry 8).
import "server-only";
import { randomUUID } from "node:crypto";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { EmailSender } from "../email";
import { googleAccessToken, googleUrl } from "./oauth";
import { GOOGLE_SCOPES } from "./spec";

const GMAIL = "https://gmail.googleapis.com";
const SEND_PATH = "/gmail/v1/users/me/messages/send";
// EN97 [A]: Google states no size limit for messages.send (row 3), only 25 MB of content and attachments before encoding; our text
// emails stay far under this cap on the encoded message.
export const GMAIL_MAX_RAW = 1_000_000;
// Row 5: 6,000 quota units a minute per user, 100 per send.
const SENDS_PER_MINUTE = 60;

// ---------------------------------------------------------------- the message

// One address, nothing a header could be split on (a contact's address passed the database's own check before this).
const ADDRESS = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+$/;
const HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,60}$/;
const HEADER_VALUE = /^[\x20-\x7e]{0,900}$/; // printable ASCII on one line (the List-Unsubscribe pair is)
// Headers this file writes itself, each once (sender guidelines: From, To, Subject and Date once only; row 34).
const OWN = new Set(["from", "reply-to", "to", "cc", "bcc", "subject", "date", "message-id", "mime-version", "content-type", "content-transfer-encoding"]);
// A from-name (Task 81): 1 to 60 characters on one line, not blank (the workflow's settings and the step's params check the same).
const FROM_NAME = /^[^\x00-\x1f\x7f]{1,60}$/u;

// RFC 2047: a subject that is not plain ASCII becomes "B" encoded words of whole characters, each at most 75 characters (42 bytes of text
// is 56 of base64, 68 with its delimiters), folded so that no header line passes 78 (RFC 5322) (row 35).
function encodeWords(subject: string): string {
  const words: string[] = [];
  let chunk = "";
  for (const character of subject) {
    if (chunk && Buffer.byteLength(chunk + character) > 42) {
      words.push(chunk);
      chunk = "";
    }
    chunk += character;
  }
  if (chunk) words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word, "utf8").toString("base64")}?=`).join("\r\n ");
}
const encodeSubject = (subject: string) => (/^[\x20-\x7e]*$/.test(subject) ? subject : encodeWords(subject));
// The From header (Task 81): the account's address, after the from-name when there is one: plain ASCII as a quoted string (RFC 5322
// 3.2.4: \ and " escaped), anything else as RFC 2047 words.
function fromHeader(address: string, name: string | undefined): string {
  if (name === undefined) return address;
  const display = /^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/[\\"]/g, "\\$&")}"` : encodeWords(name);
  return `${display} <${address}>`;
}

const wrap = (text: string, width: number) => text.match(new RegExp(`.{1,${width}}`, "g"))?.join("\r\n") ?? "";

/**
 * The guards every sender applies to a message's parts (Task 21; Resend's sender too, Task 58): one address each in From, To and Reply-To,
 * a from-name and a subject of one line, and only extra headers this app adds (printable ASCII, never one the sender writes itself).
 * Throws on anything that could inject a header; answers the extra headers.
 */
export function checkEmailParts(input: { from: string; to: string; subject: string; headers?: Record<string, string>; fromName?: string; replyTo?: string; cc?: string[]; bcc?: string[] }): [string, string][] {
  const { from, to, subject, headers = {}, fromName, replyTo, cc = [], bcc = [] } = input;
  if (!ADDRESS.test(from) || !ADDRESS.test(to) || (replyTo !== undefined && !ADDRESS.test(replyTo))) throw new Error("not one email address");
  if (![...cc, ...bcc].every((address) => ADDRESS.test(address)) || cc.length > 10 || bcc.length > 10) throw new Error("not a list of email addresses");
  if (fromName !== undefined && (!FROM_NAME.test(fromName) || fromName.trim() === "")) throw new Error("a from name is one short line");
  if (/[\r\n]/.test(subject)) throw new Error("a subject is one line");
  return Object.entries(headers).map(([name, value]) => {
    if (!HEADER_NAME.test(name) || OWN.has(name.toLowerCase()) || !HEADER_VALUE.test(value)) throw new Error("not a header this sender adds");
    return [name, value];
  });
}

/**
 * The RFC 2822 message Gmail's `raw` takes, base64url (no padding): From (the from-name, if any, before the account's address), Reply-To
 * when given, To, Subject, Date, Message-ID once each, a UTF-8 plain-text body in base64 (CRLF line ends, lines of 76), and the caller's
 * extra headers (List-Unsubscribe and List-Unsubscribe-Post on marketing mail). Throws on anything that could inject a header: a line
 * break, a second address, a header this function writes itself.
 */
export function buildMime(input: { from: string; to: string; subject: string; body: string; headers?: Record<string, string>; fromName?: string; replyTo?: string; cc?: string[]; bcc?: string[] }): string {
  const { from, to, subject, body, fromName, replyTo, cc = [], bcc = [] } = input;
  const extra = checkEmailParts(input).map(([name, value]) => `${name}: ${value}`);
  const lines = [
    `From: ${fromHeader(from, fromName)}`,
    ...(replyTo === undefined ? [] : [`Reply-To: ${replyTo}`]),
    `To: ${to}`,
    // Task R4a-2: Gmail sends to the Bcc addresses and leaves the line out of what it delivers
    ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []),
    ...(bcc.length ? [`Bcc: ${bcc.join(", ")}`] : []),
    `Subject: ${encodeSubject(subject)}`,
    `Date: ${new Date().toUTCString().replace(/GMT$/, "+0000")}`,
    `Message-ID: <${randomUUID()}@${from.slice(from.lastIndexOf("@") + 1)}>`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    ...extra,
  ];
  const content = wrap(Buffer.from(body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64"), 76);
  return Buffer.from(`${lines.join("\r\n")}\r\n\r\n${content}\r\n`, "utf8").toString("base64url");
}

// ---------------------------------------------------------------- errors

// Gmail's errors by their reason (verify rows 30-32; carry 17): a status alone is ambiguous for 403. 401 stays GMAIL_HTTP_401 (auth: the
// connection is marked and the step waits for the owner); other 4xx are GMAIL_HTTP_<status>, permanent; 5xx may have been sent, so a
// message is never sent again (spec 4.3).
type GmailErrorBody = { error?: { message?: unknown; errors?: { reason?: unknown }[] } };
export function gmailError(status: number, body: unknown): string | null {
  const error = (typeof body === "object" && body !== null ? (body as GmailErrorBody).error : undefined) ?? {};
  const reason = Array.isArray(error.errors) ? error.errors[0]?.reason : undefined;
  const message = typeof error.message === "string" ? error.message : "";
  if (status === 429) return "GMAIL_RATE_LIMIT";
  if (status === 403 && (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded")) return "GMAIL_RATE_LIMIT";
  if (status === 403 && reason === "dailyLimitExceeded") return "GMAIL_DAILY_LIMIT";
  if (status === 403 && reason === "domainPolicy") return "GMAIL_DOMAIN_POLICY";
  if (status === 400 && /invalid (to|cc|bcc) header|invalid recipient/i.test(message)) return "GMAIL_BAD_RECIPIENT";
  return null;
}

// Being told to slow down is a 429 to the engine, whatever status Google used (403 rateLimitExceeded): the ladder, never "auth".
const SLOW_DOWN = new Set(["GMAIL_RATE_LIMIT", "GMAIL_DAILY_LIMIT"]);
export function asSlowDown(error: unknown): never {
  if (error instanceof ProviderError && SLOW_DOWN.has(error.code)) throw new ProviderError(error.code, 429, error.reached, error.retryAfterMs);
  throw error;
}

// ---------------------------------------------------------------- the sender

// ponytail: per server instance, kept in memory: one send at a time per mailbox and at most 60 in any minute (row 5; "too many
// concurrent requests for user" exists, row 30). Two instances can together pass it; Google's own 429 then climbs the ladder.
const mailboxes = new Map<number, { times: number[]; chain: Promise<unknown> }>();

function inTurn<T>(clientId: number, work: () => Promise<T>): Promise<T> {
  const box = mailboxes.get(clientId) ?? { times: [], chain: Promise.resolve() };
  mailboxes.set(clientId, box);
  const turn = box.chain.then(() => {
    const now = Date.now();
    box.times = box.times.filter((at) => at > now - 60_000);
    if (box.times.length >= SENDS_PER_MINUTE) throw new ProviderError("GMAIL_RATE_LIMIT", 429, false, box.times[0]! + 60_000 - now);
    box.times.push(now);
    return work();
  });
  box.chain = turn.catch(() => {});
  return turn;
}

/** The sender for the client of `db`: its Google connection, connected with the Gmail permission and an account address (EN96). */
export function gmailSender(db: ScopedDb): EmailSender {
  return {
    async send({ clientId, to, subject, body, headers, fromName, replyTo, cc, bcc }) {
      const { data, error } = await db.select("connections", "status, scopes, account_ref").eq("provider", "google").maybeSingle();
      if (error) throw notReached(new DbError("read the Google connection", error.code));
      const connection = data as { status: string; scopes: string[] | null; account_ref: string | null } | null;
      // Each of these waits for the owner (401, auth): the step holds with CONNECTION_INVALID and the card says what to do
      if (connection?.status !== "connected") throw new ProviderError("GOOGLE_NOT_CONNECTED", 401, false, null);
      if (!connection.scopes?.includes(GOOGLE_SCOPES.gmail)) throw new ProviderError("GMAIL_SCOPE_MISSING", 401, false, null);
      if (!connection.account_ref) throw new ProviderError("GOOGLE_EMAIL_MISSING", 401, false, null);
      let raw: string;
      try {
        raw = buildMime({ from: connection.account_ref, to, subject, body, headers, fromName, replyTo, cc, bcc });
      } catch {
        throw new ProviderError("GMAIL_BAD_MESSAGE", 400, false, null);
      }
      if (raw.length > GMAIL_MAX_RAW) throw new ProviderError("MESSAGE_TOO_LARGE", 400, false, null);

      return inTurn(clientId, async () => {
        let token: string;
        try {
          token = await googleAccessToken(db);
        } catch (failure) {
          throw notReached(failure);
        }
        const response = await providerFetch(
          "gmail",
          googleUrl(GMAIL, SEND_PATH),
          { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ raw }) },
          { mapError: gmailError },
        ).catch(asSlowDown);
        const answer = (await response.json().catch(() => null)) as { id?: unknown } | null;
        // accepted (200); an answer without an id still went, so it is recorded under an id of ours (messages keep one per provider id)
        return { providerId: typeof answer?.id === "string" && answer.id ? answer.id : `gmail-${randomUUID()}` };
      });
    },
  };
}

// A database error before anything left: a code on the ladder, not reached (a send step's thrown error is otherwise "unknown").
function notReached(error: unknown): unknown {
  if (!(error instanceof DbError)) return error;
  return new ProviderError(error.code && /^[0-9A-Z]{5}$/.test(error.code) ? `DB_${error.code}` : "UNEXPECTED", null, false, null);
}
