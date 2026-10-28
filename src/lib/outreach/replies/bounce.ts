// Task R6d-1 (lead engine spec rev 8 R6d "Reading"; Ruling EN463 D2): reading one Gmail message as the outreach poll gets it (users.messages.get
// with format full: {id, threadId, labelIds, internalDate (epoch ms when Gmail accepted it), payload: MessagePart {mimeType, headers[{name,
// value}], body {data: base64url}, parts[]}}; developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages, read 2026-10-27),
// then whether it is a delivery status notification (RFC 3464: a multipart/report whose message/delivery-status part holds, per recipient,
// Final-Recipient, Action failed or delayed, and a Status class 5 permanent or 4 temporary) and of which recipient, Gmail's own sending limit
// (5.4.5, "You have reached a limit for sending mail": a warning about the mailbox, not a bounce of the address), or a warning from Google
// itself about a suspension or a limit. Pure: nothing is fetched or logged here.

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
  /** The first text/plain part, else the first text/html part without its tags. */
  text: string;
  parts: { type: string; text: string }[];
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
  const parts: { type: string; text: string }[] = [];
  const walk = (part: GmailPart) => {
    if (part.parts?.length) part.parts.forEach(walk);
    else if (part.body?.data) parts.push({ type: (part.mimeType ?? "").toLowerCase(), text: decode(part.body.data).replace(/\r\n?/g, "\n") });
  };
  if (message.payload) walk(message.payload);
  const plain = parts.find((p) => p.type === "text/plain");
  const html = parts.find((p) => p.type === "text/html");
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

export type DsnBounce = { recipient: string | null; permanent: boolean };

const DAEMON = /^(mailer-daemon|postmaster)@/i;
// Gmail's own sending limit (Workspace "Gmail sending limits": 550 5.4.5 Daily user sending limit exceeded)
const LIMIT = /\b5\.4\.5\b|limit for sending mail|sending limit|sending quota/i;
const STATUS = /\b([245])\.\d{1,3}\.\d{1,3}\b/;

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
 * Whether `mail` is a delivery status notification: null when it is not (or it says the mail was delivered or relayed); "limit" for Gmail's
 * own sending limit; else the bounce of its recipient (null when it names none: the poll matches it by its thread), permanent unless it says
 * delayed or gives a 4.x.x status.
 */
export function readDsn(mail: Mail): DsnBounce | "limit" | null {
  const report = mail.parts.find((p) => p.type === "message/delivery-status");
  const isDsn = DAEMON.test(mail.from ?? "") || /report-type\s*=\s*"?delivery-status/i.test(mail.headers["content-type"] ?? "") || report !== undefined;
  if (!isDsn) return null;
  const notices = mail.parts.filter((p) => p.type.startsWith("text/") || p.type === "message/delivery-status").map((p) => p.text).join("\n");
  if (LIMIT.test(`${mail.subject}\n${notices}`)) return "limit";
  const fields = report ? recipientFields(report.text) : null;
  const action = fields?.action?.toLowerCase();
  if (action === "delivered" || action === "relayed" || action === "expanded") return null;
  const status = STATUS.exec(fields?.status ?? "")?.[1] ?? STATUS.exec(notices)?.[1];
  const recipient = recipientOf(fields?.["final-recipient"]) ?? recipientOf(fields?.["original-recipient"]) ?? addressOf(mail.headers["x-failed-recipients"]?.split(",")[0]);
  const temporary = action === "delayed" || (action !== "failed" && (status === "4" || (!status && /\(delay\)/i.test(mail.subject))));
  return { recipient, permanent: !temporary };
}

// ---------------------------------------------------------------- Google's own warnings

const WARNS = /suspend|disabled|limit|restrict|blocked/i;
/** A warning from Google itself (google.com or a subdomain of it) about a suspension or a limit; R6c-4's health job then pauses and lowers modes. */
export function googleWarning(mail: Mail): boolean {
  const domain = mail.from?.slice(mail.from.lastIndexOf("@") + 1) ?? "";
  return (domain === "google.com" || domain.endsWith(".google.com")) && WARNS.test(`${mail.subject}\n${mail.text}`);
}
