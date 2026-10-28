// Task R6d-1 (lead engine spec rev 8 R6d "Reading"; Ruling EN463 D2): reading one Gmail message as the outreach poll gets it (users.messages.get
// with format full: {id, threadId, labelIds, internalDate (epoch ms when Gmail accepted it), payload: MessagePart {mimeType, headers[{name,
// value}], body {data: base64url}, parts[]}}; developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages, read 2026-10-27),
// then whether it is a delivery status notification (RFC 3464: a multipart/report whose message/delivery-status part holds, per recipient,
// Final-Recipient, Action and Status) and of which recipient, Gmail's own sending limit (5.4.5, "You have reached a limit for sending mail": a
// warning about the mailbox, not a bounce of the address), or a warning from Google itself about a suspension or a sending limit. Pure:
// nothing is fetched or logged here.
// Fix round 1 (Ruling EN468 Y2, Y3, Q1; review Y7, Y8, Y9): the status class decides, never Action alone: hard is 5.1.x and 5.2.1 (the
// address is gone or disabled), rejected is 5.7.x (policy, reputation, authentication: about our mail, not the address), every other 4.x.x or
// 5.x.x and a report with no status is soft; delivered, relayed or expanded is "delivered" (neither a bounce nor a reply). A notice is a DSN
// only as the message's own top-level report, or from a mailer daemon or postmaster with a status in it; a report forwarded inside a reply
// (message/rfc822) is the reply's attachment: never read as a bounce, and never the reply's text. Google's warnings are a suspension or a
// sending limit only, never a security or sign-in notice.
// Fix round 2 (Ruling EN470 Z8): a top-level delivery-report header is a DSN even without an inline report part; without a report, the last
// status in the notice decides; Microsoft 365's 5.4.1 "Recipient address rejected" is hard.

export type GmailPart = { mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { data?: string; size?: number }; parts?: GmailPart[] };
export type GmailMessage = { id: string; threadId?: string; labelIds?: string[]; internalDate?: string; payload?: GmailPart };

/** One message, read: its sender's address (lower case), subject, top-level headers (names in lower case), its leaf parts' text, and the text a person wrote. */
export type Mail = {
  id: string;
  threadId: string | null;
  receivedAt: Date;
  from: string | null;
  subject: string;
  headers: Record<string, string>;
  /** The first text/plain part, else the first text/html part without its tags (never one inside a forwarded message). */
  text: string;
  /** Each leaf part: `top` when a direct child of the message's top-level part; `nested` when inside a forwarded message (message/rfc822). */
  parts: { type: string; text: string; top: boolean; nested: boolean }[];
};

const decode = (data: string | undefined) => (data ? Buffer.from(data, "base64url").toString("utf8") : "");
const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" };
const fromHtml = (html: string) =>
  html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(nbsp|amp|lt|gt|quot|#39|apos);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/[ \t]+\n/g, "\n")
    .trim();
/** The address in a From header ("Dee Cole <Dee@x.example>" or a bare address), lower case; null when there is none. */
const addressOf = (from: string | undefined) => {
  const address = (/<([^<>\s]+@[^<>\s]+)>/.exec(from ?? "")?.[1] ?? /[^\s<>"]+@[^\s<>"]+/.exec(from ?? "")?.[0])?.toLowerCase();
  return address ?? null;
};

export function readMail(message: GmailMessage): Mail {
  const headers: Record<string, string> = {};
  for (const h of message.payload?.headers ?? []) headers[h.name.toLowerCase()] ??= h.value;
  const parts: Mail["parts"] = [];
  const walk = (part: GmailPart, depth: number, nested: boolean) => {
    const inside = nested || (part.mimeType ?? "").toLowerCase() === "message/rfc822";
    if (part.parts?.length) part.parts.forEach((child) => walk(child, depth + 1, inside));
    else if (part.body?.data) {
      parts.push({ type: (part.mimeType ?? "").toLowerCase(), text: decode(part.body.data).replace(/\r\n?/g, "\n"), top: depth <= 1, nested });
    }
  };
  if (message.payload) walk(message.payload, 0, false);
  const own = parts.filter((p) => !p.nested);
  const plain = own.find((p) => p.type === "text/plain");
  const html = own.find((p) => p.type === "text/html");
  const internal = Number(message.internalDate);
  const dated = Date.parse(headers.date ?? "");
  return {
    id: message.id,
    threadId: message.threadId ?? null,
    receivedAt: new Date(Number.isFinite(internal) && internal > 0 ? internal : Number.isFinite(dated) ? dated : Date.now()),
    from: addressOf(headers.from),
    subject: headers.subject ?? "",
    headers,
    text: plain ? plain.text : html ? fromHtml(html.text) : "",
    parts,
  };
}

// ---------------------------------------------------------------- delivery status notifications

/** hard: the address is gone or disabled (5.1.x, 5.2.1); rejected: a policy or reputation block of our mail (5.7.x); soft: everything else. */
export type BounceClass = "hard" | "rejected" | "soft";
export type DsnBounce = { recipient: string | null; class: BounceClass };

const DAEMON = /^(mailer-daemon|postmaster)@/i;
// Gmail's own sending limit (Workspace "Gmail sending limits": 550 5.4.5 Daily user sending limit exceeded)
const LIMIT = /\b5\.4\.5\b|limit for sending mail|sending limit|sending quota/i;
const STATUS = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/;
const STATUSES = new RegExp(STATUS.source, "g");
// Microsoft 365's 5.4.1 for a recipient that does not exist (directory-based edge blocking): "550 5.4.1 Recipient address rejected: Access denied"
const NO_RECIPIENT = /recipient address rejected|recipient not found/i;

// The per-recipient fields of a message/delivery-status part (folded lines unfolded): the first recipient block that says what happened.
function recipientFields(text: string): Record<string, string> | null {
  const blocks = text.replace(/\n[ \t]+/g, " ").split(/\n\s*\n/).slice(1); // the first block is the message's own fields
  for (const block of blocks) {
    const fields: Record<string, string> = {};
    for (const line of block.split("\n")) {
      const at = line.indexOf(":");
      if (at > 0) fields[line.slice(0, at).trim().toLowerCase()] ??= line.slice(at + 1).trim();
    }
    if (fields.action || fields.status || fields["final-recipient"]) return fields;
  }
  return null;
}
const recipientOf = (value: string | undefined) => (value ? addressOf(value.replace(/^[a-z0-9-]+\s*;\s*/i, "")) : null);

/**
 * A status's class: 5.1.x and 5.2.1 hard, and 5.4.1 when the notice's `words` say the recipient was not found (Microsoft 365's; fix round
 * 2, EN470 Z8); 5.7.x rejected; any other (or none) soft.
 */
export function classOf(status: string | null, words = ""): BounceClass {
  const m = status ? STATUS.exec(status) : null;
  if (!m || m[1] !== "5") return "soft";
  if (m[2] === "1" || (m[2] === "2" && m[3] === "1") || (m[2] === "4" && m[3] === "1" && NO_RECIPIENT.test(words))) return "hard";
  return m[2] === "7" ? "rejected" : "soft";
}

/**
 * Whether `mail` is a delivery status notification: null when it is not; "delivered" when it says the mail went (delivered, relayed or
 * expanded); "limit" for Gmail's own sending limit; else the bounce of its recipient (null when it names none: the poll matches it by its
 * thread) and its class.
 */
export function readDsn(mail: Mail): DsnBounce | "limit" | "delivered" | null {
  const type = mail.headers["content-type"];
  const report = mail.parts.find((p) => p.type === "message/delivery-status" && p.top && !p.nested);
  // fix round 2 (EN470 Z8): the message's own header saying it is a delivery report makes it one, its report part inline or not (an
  // Exchange notice's may be an attachment)
  const reportHeader = /^multipart\/report\b/i.test(type ?? "") && /report-type\s*=\s*"?delivery-status/i.test(type ?? "");
  const topReport = reportHeader || (report !== undefined && /^multipart\/report/i.test(type ?? "multipart/report"));
  const notices = mail.parts.filter((p) => !p.nested && (p.type.startsWith("text/") || p.type === "message/delivery-status")).map((p) => p.text).join("\n");
  const daemon = DAEMON.test(mail.from ?? "") && (STATUS.test(notices) || mail.headers["x-failed-recipients"] !== undefined);
  if (!topReport && !daemon) return null;
  if (LIMIT.test(`${mail.subject}\n${notices}`)) return "limit";
  const fields = topReport && report ? recipientFields(report.text) : null;
  const action = fields?.action?.toLowerCase();
  // the report's Status, else the last status in the notice (EN470 Z8: a transcript's "250 2.1.0 Sender OK" comes before its "550 5.1.1")
  const status = STATUS.exec(fields?.status ?? "")?.[0] ?? [...notices.matchAll(STATUSES)].at(-1)?.[0] ?? null;
  if (action === "delivered" || action === "relayed" || action === "expanded" || status?.startsWith("2.")) return "delivered";
  const recipient = recipientOf(fields?.["final-recipient"]) ?? recipientOf(fields?.["original-recipient"]) ?? addressOf(mail.headers["x-failed-recipients"]?.split(",")[0]);
  return { recipient, class: classOf(status, `${fields?.["diagnostic-code"] ?? ""}\n${notices}`) };
}

// ---------------------------------------------------------------- Google's own warnings

// a suspension or a sending limit, in Google's own words; a security or sign-in notice is never one (review Y9)
const WARNS = /has been (?:suspended|disabled)|account (?:is |was )?(?:suspended|disabled)|suspended your|sending limit|limit for sending|sending quota|daily (?:user )?sending/i;
const NOT_WARNS = /security alert|sign-?in|signing in|signed in/i;
/** A warning from Google itself (google.com or a subdomain of it) about a suspension or a sending limit; R6c-4's health job then pauses and lowers modes. */
export function googleWarning(mail: Mail): boolean {
  const domain = mail.from?.slice(mail.from.lastIndexOf("@") + 1) ?? "";
  const words = `${mail.subject}\n${mail.text}`;
  return (domain === "google.com" || domain.endsWith(".google.com")) && WARNS.test(words) && !NOT_WARNS.test(words);
}
