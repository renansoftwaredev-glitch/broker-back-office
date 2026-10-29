// Replies to the client's email through its own Resend account (Task R6d-3; spec R6d "Reading"; EN428 C27). The client's mail carries a
// Reply-To on its reply subdomain (reply-address.ts, set by the sender in client.ts); Resend receives the reply and posts email.received to
// the client's own webhook (webhook.ts checks the signature first). The event holds metadata only, so the email is read once through Resend's
// Receiving API (GET /emails/receiving/{id}) with the client's own key. It is stored as an inbound email of the contact the sender's address
// belongs to (when the mail authenticates, R6d-3c C239), else the contact its reply address names, else a new contact (an unknown sender
// is a normal inbound thread, never dropped; EN428 C27); then message.replied once, so a sequence set to stop on a reply ends. Only the sender, the subject and the text are kept (the
// Conversations thread); no payload, header or address goes into a log (codes and the client's id only).
import "server-only";
import { z } from "zod";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { prepareImportRows } from "@/lib/contacts/prepare-import";
import type { Json } from "@/lib/database.types";
import { replyText } from "@/lib/outreach/replies/labels";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { replyDomainOf } from "./spec";
import { resendCall, resendKey } from "./client";
import { replyContactOf, replyShaped } from "./reply-address";

const MAX_SUBJECT = 300; // [A] as the outreach replies (R6d-1)
const MAX_BODY = 4_000; // [A] R6d-1's bound on a reply's own words (replyText)
const EMAIL = z.email();
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : null);

export type Received = { from: string; first: string | null; last: string | null; subject: string | null; body: string; automatic: boolean; verified: boolean };

// ponytail: a plain HTML-to-text pass (scripts, styles and the head out, a line per block or break, five entities); a mail with only an
// HTML part is rare from a person's reply. Use a parser if HTML-only replies read badly.
function htmlText(html: string): string {
  let page = html;
  const uri = /^data:([^,]*),/i.exec(page);
  if (uri) {
    const payload = page.slice(uri[0].length);
    try {
      page = /;base64$/i.test(uri[1]!) ? Buffer.from(payload, "base64").toString("utf8") : decodeURIComponent(payload);
    } catch {
      return "";
    }
  }
  return page
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

// The display name of a From header ("Ana Lopez" <ana@example.test>), first word and the rest; none when it is only the address.
function nameOf(header: string | null): { first: string | null; last: string | null } {
  const display = header && header.includes("<") ? header.slice(0, header.indexOf("<")).trim().replace(/^"|"$/g, "").trim() : "";
  if (!display || display.includes("@")) return { first: null, last: null };
  const [first, ...rest] = display.split(/\s+/);
  return { first: first!.slice(0, 100), last: rest.length ? rest.join(" ").slice(0, 100) : null };
}

/** A received email as Resend's Receiving API gives it, read as what Conversations keeps; null without a sender address. */
export function readReceived(answer: unknown): Received | null {
  if (!isRecord(answer)) return null;
  const given = text(answer.from) ?? ""; // the bare address (Resend's docs); "Name <address>" read too, should it come
  const from = (/<([^>]+)>/.exec(given)?.[1] ?? given).trim().toLowerCase();
  if (!EMAIL.safeParse(from).success) return null;
  const headers = headersOf(answer.headers);
  const raw = text(answer.text)?.trim() ? text(answer.text)! : text(answer.html) ? htmlText(text(answer.html)!) : "";
  const whole = raw.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  // the reply's own words above the quoted thread (R6d-1's replyText: our email is already in the thread); all quote keeps the text
  const body = replyText(whole) || whole.slice(0, MAX_BODY);
  const subject = text(answer.subject)?.trim().slice(0, MAX_SUBJECT) || null;
  return { from, ...nameOf(headers.from ?? null), subject, body, automatic: automaticMail(headers), verified: authenticated(answer.authentication) };
}

// Task R6d-3c (C239): whether the sender is the one its From address names. The Receiving API's `authentication` holds the SPF, DKIM and
// DMARC results Resend's receiving server computed (not read from the headers, so a sender cannot forge them), each pass, fail, gray,
// processing_failed or unknown; null for emails received before the field came [R:
// https://resend.com/docs/api-reference/emails/retrieve-received-email]. Verified: DMARC passes, or the From domain has no DMARC policy
// (dmarc "gray": SPF or DKIM passed but no policy or p=none [R]) and DKIM passes (dkim is "gray" when the signing domain is not the From
// domain [R], so a pass is signed by it). SPF alone is not enough there: its pass is for the envelope's domain, not shown to be the From's [A].
function authenticated(given: unknown): boolean {
  if (!isRecord(given)) return false;
  return given.dmarc === "pass" || (given.dmarc === "gray" && given.dkim === "pass");
}

// An automatic answer (an out-of-office, a list's mail): kept in the thread, ends nothing. RFC 3834's Auto-Submitted other than "no"; EN477
// M5: also Precedence auto_reply, bulk, junk or list, and X-Autoreply, X-Autorespond or X-Auto-Response-Suppress there at all (the
// headers older and hosted autoresponders send instead).
const AUTO_PRECEDENCE = new Set(["auto_reply", "bulk", "junk", "list"]);
const AUTO_FLAGS = ["x-autoreply", "x-autorespond", "x-auto-response-suppress"];
function automaticMail(headers: Record<string, string | null>): boolean {
  const submitted = headers["auto-submitted"]?.trim().toLowerCase();
  if (submitted && submitted !== "no") return true;
  if (AUTO_PRECEDENCE.has(headers.precedence?.trim().toLowerCase() ?? "")) return true;
  return AUTO_FLAGS.some((name) => typeof headers[name] === "string");
}

// The email's headers by lower-case name. Resend's Receiving API gives an object of name to value [R:
// https://resend.com/docs/api-reference/emails/retrieve-received-email]; EN477 M8: a list of {name, value} pairs reads the same, entries
// of any other shape are skipped.
function headersOf(given: unknown): Record<string, string | null> {
  const pairs: [string, unknown][] = Array.isArray(given)
    ? given.filter((h): h is { name: string; value: unknown } => isRecord(h) && typeof h.name === "string").map((h) => [h.name, h.value])
    : isRecord(given) ? Object.entries(given) : [];
  return Object.fromEntries(pairs.map(([name, value]) => [name.toLowerCase(), text(value)]));
}

export type InboundOutcome = "stored" | "duplicate" | "ignored" | "unreadable";

// The client's contact for a reply: by the sender's address (contacts.email_key, the stored lower-case address and its index), else by the
// reply address it was sent to, else a new contact (a lead from "Email", made as the inbound text's are: a fill-only import of a lead).
// Task R6d-3c (C239): the sender's address counts only for mail that authenticates (`verified`); mail that does not reaches here only with
// a reply address whose tag verifies (receiveResendInbound), and files on the contact that tag names, or nowhere. `tagged`: the contacts the
// verified tags name, in the recipients' order.
async function contactFor(db: ScopedDb, mail: Received, tagged: number[]): Promise<number | null> {
  if (mail.verified) {
    const byAddress = await db.select("contacts", "id").eq("email_key", mail.from).order("id").limit(1).maybeSingle();
    if (byAddress.error) throw new DbError("find the contact", byAddress.error.code);
    if (byAddress.data) return (byAddress.data as { id: number }).id;
  }
  for (const named of tagged) {
    const found = await db.select("contacts", "id").eq("id", named).maybeSingle();
    if (found.error) throw new DbError("find the contact", found.error.code);
    if (found.data) return named;
  }
  if (!mail.verified) return null; // its tag names a contact no longer there: no new contact from an address not shown to be the sender's
  const row = prepareImportRows([{ email: mail.from, first_name: mail.first ?? undefined, last_name: mail.last ?? undefined, source: "Email" }], []).rows[0];
  if (!row?.email) return null;
  // R6d-3c (C241): a lead in the import itself (`lead`), so no second write can fail and leave it an import that a retry finds by address
  const imported = await db.rpc("import_contacts", { p_rows: [{ ...row, lead: true }] as unknown as Json, p_fill_only: true });
  if (imported.error) throw new DbError("save the contact", imported.error.code);
  return imported.data?.[0]?.contact_id ?? null;
}

/**
 * One email.received event of the client (its signature already checked). Mail to no address on the client's reply subdomain is not ours
 * ("ignored", nothing read). A read Resend refuses for good (a 4xx: the email or the key is gone) is "unreadable", logged by code (a retry
 * would fail the same way); a Resend outage throws, so the route answers 500 and Resend tries again. Stored once per email (messages'
 * provider id); a delivery that finds it stored still queues its message.replied, so a retry after a failure never loses it.
 */
export async function receiveResendInbound(db: ScopedDb, clientId: number, emailId: string, data: Record<string, unknown>): Promise<InboundOutcome> {
  const unreadable = (code: string) => {
    console.error("resend inbound: not read", { code, clientId });
    return "unreadable" as const;
  };
  let connection: { key: string; from: string; receiving: boolean; replyDomains: string[] };
  try {
    connection = await resendKey(db, { connected: false });
  } catch (error) {
    if (error instanceof ProviderError && error.code === "RESEND_NOT_CONNECTED") return unreadable(error.code);
    throw error;
  }
  const replyDomain = replyDomainOf(connection.from.slice(connection.from.lastIndexOf("@") + 1));
  const recipients = ["to", "cc", "bcc", "received_for"].flatMap((field) => (Array.isArray(data[field]) ? (data[field] as unknown[]) : [])).filter((v): v is string => typeof v === "string");
  const addresses = recipients.map((a) => (/<([^>]+)>/.exec(a)?.[1] ?? a).trim());
  const replyTo = addresses.filter((a) => a.toLowerCase().endsWith(`@${replyDomain}`));
  // Resend's webhooks cover the whole account, and another client may share it and the domain, now (EN477 I1) or before (EN478 R1: a holder
  // swap). The tag decides first: a reply address whose tag verifies for this client is its mail, even when it no longer holds `receiving`
  // (it issued that address); one shaped like a reply address whose tag does not is another client's, or forged: ignored, never read. Only
  // an address with no tag (typed by hand) goes to the client that holds `receiving` for the reply domain (one per domain,
  // connections_resend_reply_domain_key), so a reply is filed once, by the client that sent the email. R6d-3c (C253): a tag that verifies
  // counts on every reply domain this connection has used (replies to email sent before a domain change), and only this client's tag
  // verifies for it; the foreign-tag and untagged rules stay on the current domain (an old one may be another client's now).
  const domains = [replyDomain, ...connection.replyDomains];
  const tagOf = (address: string) => {
    const domain = address.slice(address.lastIndexOf("@") + 1).toLowerCase();
    return domains.includes(domain) ? replyContactOf(address, clientId, domain) : null;
  };
  const tagged = addresses.map(tagOf).filter((id) => id !== null);
  if (tagged.length === 0) {
    if (replyTo.some((address) => replyShaped(address, replyDomain))) {
      console.warn("resend inbound: ignored", { code: "RESEND_INBOUND_FOREIGN_TAG", clientId });
      return "ignored";
    }
    if (replyTo.length === 0 || !connection.receiving) return "ignored";
  }

  let answer: unknown;
  try {
    answer = await resendCall<unknown>(clientId, connection.key, `/emails/receiving/${encodeURIComponent(emailId)}`);
  } catch (error) {
    const lasting = error instanceof ProviderError && error.status !== null && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
    if (lasting) return unreadable(error.code);
    throw error;
  }
  const mail = readReceived(answer);
  if (!mail) return unreadable("RESEND_INBOUND_NO_SENDER");
  // Task R6d-3c (C239): mail whose sender does not authenticate, to no reply address of this client's, is not filed: on the contact its
  // From names it could put words in that person's mouth, and as a new contact it would split one person in two (it is spam or a forgery
  // nearly always: a person's reply goes to the tagged Reply-To). It stays in the client's Resend account; logged by code only.
  if (tagged.length === 0 && !mail.verified) {
    console.warn("resend inbound: ignored", { code: "RESEND_INBOUND_UNVERIFIED", clientId });
    return "ignored";
  }
  const contactId = await contactFor(db, mail, tagged);
  if (contactId === null) return unreadable("RESEND_INBOUND_NO_CONTACT");

  const stored = await db.insert("messages", { contact_id: contactId, channel: "email", direction: "in", status: "received", provider: "resend", provider_id: emailId, subject: mail.subject, body: mail.body });
  let outcome: InboundOutcome = "stored";
  let replier = contactId;
  if (stored.error?.code === "23505") {
    const earlier = await db.select("messages", "contact_id").eq("provider", "resend").eq("provider_id", emailId).eq("direction", "in").maybeSingle();
    if (earlier.error) throw new DbError("read the stored reply", earlier.error.code);
    const was = (earlier.data as { contact_id: number | null } | null)?.contact_id;
    if (!was) return "duplicate"; // that id is another row's: nothing more
    [outcome, replier] = ["duplicate", was];
  } else if (stored.error) throw new DbError("store the reply", stored.error.code);

  if (!mail.automatic) {
    const added = await db.rpc("engine_event_add", {
      p_kind: "message.replied",
      p_source: "resend",
      p_external_id: emailId,
      p_subject_type: "contact",
      p_subject_id: replier,
      p_contact_id: replier,
      p_payload: { match: { channel: "email" } },
    });
    if (added.error) throw new DbError("queue the reply", added.error.code);
  }
  return outcome;
}
