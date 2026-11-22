// One-off customer messages (engine Task 38): a member's "Send a message" and "Request a payment" on the contact page. The same order as a
// workflow's send (step.ts sendMessage, EF7): the copy rules on the authored text (status-only clients), the placeholders, the content gate
// on the rendered text, then message_begin (the contact's send lock and the send gate, with no run), the first text's name and STOP line,
// the send to the address the gate checked, and message_finish (the timeline line and team.replied). The text sent is the one rendered
// here, never messages.body (the stored copy is masked, and for a status-only client's payment request it leaves out the link and amount,
// EN10). Reads go through the member's own session (row-level security, aal2); only message_begin, the send and message_finish use the
// service role, through the scopedDb the caller gives.
import "server-only";
import { dbFailure, fail } from "@/lib/actions/common";
import { appUrl } from "@/lib/app-url";
import { bookingLink } from "@/lib/booking/links";
import type { ActionResult } from "@/lib/actions/result";
import { type EmailSender, emailSenderFor } from "@/lib/connectors/email";
import { type SmsSender, smsSenderFor } from "@/lib/connectors/sms";
import { recordCarrierOptOut } from "@/lib/connectors/twilio/sms";
import type { Json, Tables } from "@/lib/database.types";
import { FUNDING_PACK, footedEmail, loadFundingFooter, tellFooterMissing } from "@/lib/funding/footer";
import type { ContentClass, TemplateKey } from "@/lib/funding/templates";
import { formatDateTime } from "@/lib/format";
import type { createServerSupabase } from "@/lib/supabase/server";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { clientCopyProblem, contentCheck, isStatusOnly } from "./content";
import { reasonText } from "./describe";
import { classify, DbError, ProviderError } from "./errors";
import { linkToken } from "./links";
import { connectionProviders } from "./needs";
import { type PlaceholderContext, renderText } from "./placeholders";
import { connectionFailed } from "./step";

type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;
type Channel = "sms" | "email";

const SMS_MAX = 1_600;
const PURPOSE = "transactional"; // every one-off message: a member's own, the engine's client messages, invoices and booking emails (an offer email is marketing, F2-A0)
// Texts the gate holds or blocks whose email may go now: the email has no quiet hours and its own consent rules
const HOLD_EMAIL_OK = new Set(["QUIET_HOURS", "CAP_SMS", "CAP_MARKETING", "ZONE_NEEDED"]);

/** The contact and its client as the member's own session reads them; null when the member does not reach the contact. */
export type Recipient = {
  clientId: number;
  contactId: number;
  // demo: a demo agency (sends recorded, never sent); typedDemo: a demo prospect's client, which sends nothing at all (DS-9; readRecipient sets it,
  // a recipient built by hand leaves it to the send gate's DEMO_CLIENT)
  client: { name: string; timezone: string; booking_url: string | null; review_url: string | null; pack_key: string | null; demo: boolean; typedDemo?: boolean };
  contact: { first_name: string | null; last_name: string | null; email: string | null };
  location: { phone: string | null; address: string | null } | null;
  settings: Tables<"messaging_settings"> | null;
};

export async function readRecipient(supabase: Supabase, contactId: number): Promise<Recipient | null> {
  const { data: contact, error } = await supabase.from("contacts").select("client_id, first_name, last_name, email").eq("id", contactId).maybeSingle();
  if (error) throw new DbError("read the contact", error.code);
  if (!contact) return null;
  const clientId = contact.client_id;
  const [client, location, settings, page, typedDemo] = await Promise.all([
    supabase.from("clients").select("name, timezone, booking_url, review_url, pack_key, agencies!clients_agency_id_fkey(is_demo)").eq("id", clientId).maybeSingle(),
    supabase.from("locations").select("phone, address").eq("client_id", clientId).order("id").limit(1).maybeSingle(),
    supabase.from("messaging_settings").select("*").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("client_booking_path", { p_client_id: clientId }), // Task R5b-3: {{business.booking_link}}, the default booking page
    supabase.rpc("client_is_demo", { p_client_id: clientId }), // DS-9 fix round 1 (EN846 I2)
  ]);
  for (const [what, result] of [["the client", client], ["its location", location], ["its sending rules", settings], ["its booking link", page], ["the demo line", typedDemo]] as const) {
    if (result.error) throw new DbError(`read ${what}`, result.error.code);
  }
  if (!client.data) return null;
  const { agencies, ...rest } = client.data;
  return {
    clientId,
    contactId,
    client: { ...rest, booking_url: bookingLink(page.data, rest.booking_url), demo: agencies?.is_demo === true, typedDemo: typedDemo.data === true },
    contact: { first_name: contact.first_name?.trim() || null, last_name: contact.last_name?.trim() || null, email: contact.email?.trim() || null },
    location: location.data ?? null,
    settings: settings.data ?? null,
  };
}

/** readRecipient for a server action: "Contact not found." when the member does not reach it, a database failure in words. */
export async function recipientOf(supabase: Supabase, contactId: number): Promise<Recipient> {
  let to: Recipient | null;
  try {
    to = await readRecipient(supabase, contactId);
  } catch (error) {
    throw dbFailure({ code: error instanceof DbError ? error.code : undefined }, "read the contact");
  }
  if (!to) throw fail("Contact not found.");
  return to;
}

export type OneOff = {
  channel: Channel;
  subject: string; // email only
  body: string; // authored: placeholders allowed, the same renderer as workflows
  requestId: string;
  userId: string | null; // null: the engine's own send (Task 72), which is no team reply
  // values the caller holds for this message only, read as {{event.<name>}} and {{invoice.pay_link}} (vars.pay_link); `masked` replaces
  // them in the stored copy
  values?: Record<string, string>;
  masked?: Record<string, string>;
  contentClass?: ContentClass; // a status-only client's text (gate 2a): status unless the caller says
  // Task 72: subject and body are final text (F's templates, filled by renderTemplate): no placeholders are read and the copy rules are
  // not run on them, since the caller checked the template and the staff-typed values (messageProblems, EF7), never a record's name
  rendered?: boolean;
  sendAnyway?: boolean; // default true (review M7: a member's own send); false: a closed day holds it too (Task 72)
  // Task R4a-2, the composer: a text's number (one of the client's own, checked by the caller) and an email's copies (checked addresses)
  from?: string;
  cc?: string[];
  bcc?: string[];
  // Task R4c-1: the member's words came from a suggestion (Suggest reply): sent as given, or edited; recorded on the message
  // Task R4c-2: or Auto-pilot wrote them ("auto", with what it used: aiSources); aiNonce, the suggestion's single-use nonce (EN339)
  aiAssist?: "suggested" | "edited" | "auto";
  aiNonce?: string;
  aiSources?: { keys: string[]; messages: number[] };
  // Task R4c-2 review I3: the text an Auto-pilot reply answers; a team member's message after it stops the send (STAFF_REPLIED)
  replyTo?: number;
  // Task R6f-3 fix round (EN503): the engine's own invoice send (payments/send.ts) is a system email, which the send gate lets reach a
  // prospect (C249). Server code sets it, never from a request or a workflow step; message_begin never honours it for Auto-pilot, and a
  // person's own email to a prospect is refused before the gate. Task R5d-1 (EN505 (6)): "booking", a booking's own lifecycle email (its
  // refund, its deposit link), with appointmentId: the contact's own appointment, which message_begin checks holds a deposit
  system?: "invoice" | "booking";
  appointmentId?: number;
  // Task RXb-2 (§10.8): the receptionist's text on a call, by the call's session. Set only by the receptionist's live text tool
  // (src/lib/receptionist/texts.ts, server code), never from a request, a workflow step, Auto-pilot or a person: message_begin takes it only
  // as a transactional text with none of those, from the number the call came in on (`from`, passed with it), and the gate only under that
  // call's own yes
  receptionistSession?: string;
  // Task F1-1 (funding spec §10, I1): a queued client message's template, which message_begin hands the send gate (a funding client's text
  // goes only for status_update and appointment_reminder). Set only by src/lib/connectors/client-messages.ts, from the queued row, never
  // from a request, a workflow step, Auto-pilot or a person (tests/unit/funding/text-key.test.ts pins it; message_begin refuses it with one)
  queuedTemplate?: TemplateKey;
  // Ruling EN968 (F2-N fix round 1): a person's own typed text (the composer's and the contact page's Send, Send later's drain), never a
  // suggestion's, Auto-pilot's or a payment request's. On a funding account the gate lets it go to anyone who agreed to texts unless it
  // reads as an offer (FUNDING_TEXT_OFFER); message_begin refuses it with anything but a member's own transactional text
  typed?: boolean;
  // Task F2-A0 (funding spec G5): marketing, an offer email of client-messages.ts only (server code, from the template's class, never from a
  // request): the content gate's Reg Z terms, the contact's unsubscribe line and one-click pair, the footer or FN001, the gate's marketing consent
  purpose?: "marketing";
};

/** sent: the sender took it (demo: a demo agency, nothing sent); a lost outcome is `unknown`. */
export type OneOffResult =
  | { ok: true; status: string; messageId: number }
  | { ok: false; code: string; key?: string; until?: string; emailInstead: boolean; messageId?: number }; // messageId: a lost outcome's message (Task 72 review m2)

const refused = (code: string, extra: { key?: string; until?: string; emailInstead?: boolean; messageId?: number } = {}): Extract<OneOffResult, { ok: false }> => ({ ok: false, code, emailInstead: false, ...extra });

function context(to: Recipient, values: Record<string, string>): PlaceholderContext {
  const { client } = to;
  return {
    client: { name: client.name, timezone: client.timezone, booking_url: client.booking_url, review_url: client.review_url },
    location: to.location,
    contact: to.contact,
    opportunity: null,
    appointment: null,
    invoice: null,
    owner: null,
    drafts: {},
    event: values,
    vars: values,
    links: { review: null, unsubscribe: null }, // a run's own links; a one-off message has none
  };
}

// Subject and body filled in; the first failure is the answer.
function render(texts: { subject: string; body: string }, ctx: PlaceholderContext) {
  const out = { subject: "", body: "" };
  for (const field of ["subject", "body"] as const) {
    const rendered = renderText(texts[field], ctx);
    if (!rendered.ok) return rendered;
    out[field] = rendered.text;
  }
  return { ok: true as const, ...out };
}

// Each masked value's text replaced by its mask, in subject and body.
function maskValues(out: { ok: true; subject: string; body: string }, values: Record<string, string>, masked: Record<string, string>) {
  const mask = (text: string) => Object.entries(masked).reduce((t, [name, shown]) => (values[name] ? t.split(values[name]).join(shown) : t), text);
  return { ok: true as const, subject: mask(out.subject), body: mask(out.body) };
}

type Senders = { sms?: SmsSender | null; email?: EmailSender | null };

// Everything decided before the database is asked (review M1: requestPayment runs it with a stand-in link before it makes a real one): the
// copy rules, the placeholders, the content gate, the length and a connected sender.
function prepare(db: ScopedDb, to: Recipient, message: OneOff, senders: Senders) {
  const { channel } = message;
  // DS-9 fix round 1 (EN846 I2): a typed demo client first, in its own words, never "No account is connected" (an invitation to connect a live
  // account to it): a series' Tell, Auto-pilot, Send later's tick, a booking's email
  if (to.client.typedDemo) return refused("DEMO_CLIENT");
  const texts = { subject: channel === "email" ? message.subject : "", body: message.body };
  const statusOnly = isStatusOnly(to.client.pack_key);
  if (statusOnly && !message.rendered && Object.values(texts).some((text) => clientCopyProblem(text))) return refused("CLIENT_COPY_CLAIM");
  const values = message.values ?? {};
  const out = message.rendered ? { ok: true as const, ...texts } : render(texts, context(to, values));
  if (!out.ok) return refused(out.code, { key: out.key });
  // Task C200 fix round 1 (M2, EN422): every line was the sentence of a link it has not got, and was left out: never sent empty
  if (!out.body.trim()) return refused("NOTHING_LEFT");
  // Task F1-2a: final text (a system email) masks each value it holds, as a rendered one would (its link becomes "[your link]")
  const stored = !message.masked ? out : message.rendered ? maskValues(out, values, message.masked) : render(texts, context(to, { ...values, ...message.masked }));
  if (!stored.ok) return refused(stored.code, { key: stored.key });
  const purpose: "marketing" | "transactional" = message.purpose ?? PURPOSE;
  const gate = { channel, purpose, firstSms: false, businessName: to.client.name };
  for (const text of [out.subject, out.body]) {
    const check = contentCheck(text, gate);
    if (!check.ok) return refused(check.code);
  }
  if (channel === "sms" && out.body.length > SMS_MAX) return refused("TEXT_TOO_LONG");

  const { settings, client } = to;
  const provider = (channel === "email" ? settings?.email_provider : settings?.sms_provider) ?? null;
  const sms = channel === "sms" ? (senders.sms ?? smsSenderFor(db, settings)) : null;
  const email = channel === "email" ? (senders.email ?? emailSenderFor(db, settings)) : null;
  // the email is offered only to a contact who has an address (Task R4a-2: the composer never asks "by email instead?" of a contact with none)
  if (!client.demo && (!provider || (channel === "email" ? !email : !sms))) return refused("CONNECTION_MISSING", { emailInstead: channel === "sms" && to.contact.email !== null });
  return { ok: true as const, out, stored, gate, provider, sms, email, statusOnly };
}

/** The refusal a message would meet before the send gate, in an action's words, or null (review M1). */
export function oneOffProblem(db: ScopedDb, to: Recipient, message: OneOff): Extract<ActionResult<never>, { ok: false }> | null {
  const ready = prepare(db, to, message, {});
  return ready.ok ? null : answer(ready, message.channel, to.client.timezone);
}

/** One customer message now, or the reason it cannot go. `senders`: tests hand in their own. */
export async function sendOneOff(db: ScopedDb, to: Recipient, message: OneOff, senders: Senders = {}): Promise<OneOffResult> {
  const { channel } = message;
  const ready = prepare(db, to, message, senders);
  if (!ready.ok) return ready;
  const { gate, provider, sms, email, statusOnly } = ready;
  let { out, stored } = ready;
  const { client, settings } = to;
  const { purpose } = gate;
  // Task F2-A0 (funding spec G5, F1 §9): a marketing email carries the contact's unsubscribe line and the one-click pair (RFC 8058), as the
  // engine's marketing email does (step.ts), above the footer; the stored copy reads [unsubscribe link] (private.redact_text). With no app
  // address or link secret it is refused in that code, before the gate
  let headers: Record<string, string> | undefined;
  if (channel === "email" && purpose === "marketing") {
    let link: string;
    try {
      link = appUrl(`/u/${linkToken("u", { c: to.clientId, k: to.contactId })}`);
    } catch (error) {
      if (error instanceof Error && (error.message === "APP_URL_MISSING" || error.message === "LINK_SECRET_MISSING")) return refused(error.message);
      throw error;
    }
    out = { ...out, body: `${out.body}\n\nUnsubscribe: ${link}` };
    stored = { ...stored, body: `${stored.body}\n\nUnsubscribe: ${link}` };
    headers = { "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  }
  // Task F1-1, Ruling EN650 (funding spec §9): every email a funding client sends here (a member's message or reply, Send later, an
  // invoice, a booking's email, a client message) ends with its footer, in the email and its stored copy, once: no caller adds its own
  // (the engine's email step and the signing emails, which add theirs, never come here). Warn first, refuse only marketing (FN001; a
  // one-off is transactional but for an offer email, F2-A0): with no address it goes without it, and the owners and admins are told once it
  // went (fix round 1, EN652 m1: an email the gate blocks or the sender refuses raises nothing).
  let footerMissing = false;
  if (channel === "email" && client.pack_key === FUNDING_PACK) {
    let footer: string | null;
    try {
      footer = await loadFundingFooter(db, { name: client.name, locationPhone: to.location?.phone ?? null });
    } catch (error) {
      throw new DbError("read the broker profile", (error as { code?: string }).code);
    }
    const footed = footedEmail(out.body, footer, purpose);
    if (!footed.ok) return refused(footed.code);
    footerMissing = footed.warn;
    const tail = footed.body.slice(out.body.length); // the footer paragraph, or nothing: the stored copy (its masks kept) ends the same
    out = { ...out, body: footed.body };
    stored = { ...stored, body: `${stored.body}${tail}` };
  }

  const send = {
    channel,
    purpose,
    ...(statusOnly && channel === "sms" && { content_class: message.contentClass ?? "status" }),
    provider: provider ?? "demo",
    subject: channel === "email" ? stored.subject : null,
    body: stored.body,
    request_id: message.requestId,
    user_id: message.userId,
    send_anyway: message.sendAnyway ?? true, // review M7 (EN187): a member's own send is not held by a closed day; quiet hours, consent and caps still apply
    // Task R4c-2: Auto-pilot's mark and what it used, written by message_begin with the message (before the provider call), so an
    // Auto-pilot message is never unmarked; a failed send keeps it
    ...(message.aiAssist === "auto" && { ai_assist: "auto", ai_sources: message.aiSources, reply_to: message.replyTo }),
    ...(message.system && { system: message.system }),
    ...(message.system === "booking" && { appointment_id: message.appointmentId }),
    ...(message.receptionistSession && { receptionist_session: message.receptionistSession, from: message.from ?? null }),
    ...(message.queuedTemplate && { template: message.queuedTemplate }),
    ...(message.typed && channel === "sms" && { typed: true }),
  };
  // EN279: a copy to a contact of this client follows that contact's email opt-out and Do not disturb, refused like the gate refuses (an
  // address that is no contact's goes). Checked for a new request only: one already begun is message_begin's to answer.
  const copies = channel === "email" ? [...(message.cc ?? []), ...(message.bcc ?? [])] : [];
  if (copies.length > 0) {
    const made = await db.select("messages", "id").eq("request_id", message.requestId).limit(1);
    if (made.error) throw new DbError("check the copies", made.error.code);
    if (!made.data?.length) {
      const { data: blocked, error: copyError } = await db.rpc("message_copies_check", { p_addresses: copies });
      if (copyError) throw new DbError("check the copies", copyError.code);
      const stop = blocked as { code?: string; address?: string } | null;
      if (stop?.code) return refused(stop.code, { key: stop.address });
    }
  }
  const { data, error } = await db.rpc("message_begin", { p_contact_id: to.contactId, p_send: send as Json });
  if (error) throw new DbError("check the sending rules", error.code);
  const begun = data as { go?: boolean; existing?: string; message_id?: number; first_sms?: boolean; to?: string; decision?: string; reason?: string; until?: string; fallback?: string; detail?: { match?: unknown } };
  if (begun.existing === "failed") return refused("ALREADY_FAILED");
  if (begun.existing === "unknown") return refused("SEND_UNKNOWN", { messageId: begun.message_id }); // review M3: a lost send is never "Sent."
  if (begun.existing) return { ok: true, status: begun.existing, messageId: begun.message_id! };
  if (!begun.go) {
    const reason = begun.reason ?? "GATE_ERROR";
    const offer = channel === "sms" && to.contact.email !== null && (begun.decision === "hold" ? HOLD_EMAIL_OK.has(reason) : begun.fallback === "email");
    // fix round 2 (re-review M3): a funding offer's refusal names what tripped it
    const match = reason === "FUNDING_TEXT_OFFER" && typeof begun.detail?.match === "string" ? begun.detail.match : undefined;
    return refused(reason, { until: begun.decision === "hold" ? begun.until : undefined, emailInstead: offer, ...(match && { key: match }) });
  }
  const messageId = begun.message_id!;
  // the number this text goes from, so the composer starts from it next time (Task R4a-2), and who an email was copied to (fix round 1,
  // M2), shown in the thread, and whether the words came from a suggestion (Task R4c-1); a failure to record them never stops the send
  const extra = {
    ...(channel === "sms" && message.from && { client_number: message.from }),
    ...(channel === "email" && copies.length > 0 && { cc: message.cc?.length ? message.cc : null, bcc: message.bcc?.length ? message.bcc : null }),
    ...(message.aiAssist && message.aiAssist !== "auto" && { ai_assist: message.aiAssist }),
    ...(message.aiNonce && { ai_nonce: message.aiNonce }),
  };
  if (Object.keys(extra).length > 0) {
    let { error: extraError } = await db.update("messages", extra).eq("id", messageId);
    // a suggestion already used (its nonce marks another message, EN339): this one is recorded without the mark
    if (extraError?.code === "23505" && message.aiNonce) {
      const rest: Record<string, unknown> = { ...extra };
      delete rest.ai_assist;
      delete rest.ai_nonce;
      extraError = Object.keys(rest).length > 0 ? (await db.update("messages", rest).eq("id", messageId)).error : null;
    }
    if (extraError) console.error("one-off message: its number or copies were not recorded", { code: extraError.code, clientId: to.clientId, messageId });
  }

  // the contact's first text gets the business name and the STOP line, in the sent text and the stored copy alike
  let body = out.body;
  if (channel === "sms" && begun.first_sms) {
    const first = contentCheck(body, { ...gate, firstSms: true });
    const keep = contentCheck(stored.body, { ...gate, firstSms: true });
    if (first.ok) body = first.text;
    if (keep.ok && keep.text !== stored.body) {
      const { error: updateError } = await db.update("messages", { body: keep.text }).eq("id", messageId);
      if (updateError) throw new DbError("record the text", updateError.code);
    }
  }
  if (channel === "sms" && body.length > SMS_MAX) return finish(db, messageId, "failed", null, "TEXT_TOO_LONG");

  let providerId: string;
  try {
    if (client.demo) providerId = "demo";
    else if (email) {
      const copies = { ...(message.cc?.length && { cc: message.cc }), ...(message.bcc?.length && { bcc: message.bcc }) };
      providerId = (await email.send({ clientId: to.clientId, to: String(begun.to), subject: out.subject, body, idempotencyKey: `trifecta-message-${message.requestId}`, contactId: to.contactId, ...copies, ...(headers && { headers }) })).providerId;
    } else providerId = (await sms!.send({ clientId: to.clientId, to: String(begun.to), body, messageId, ...(message.from && { from: message.from }) })).providerId;
  } catch (failure) {
    const code = failure instanceof ProviderError && /^[A-Z0-9_]{1,64}$/.test(failure.code) ? failure.code : "UNEXPECTED";
    console.error("one-off message: the provider call failed", { code, clientId: to.clientId, messageId });
    // the recipient opted out of texts at the carrier (Twilio's 21610): the number is suppressed, so the gate blocks it next time
    if (code === "TWILIO_21610") await recordCarrierOptOut(db, to.contactId, String(begun.to)).catch(() => console.error("one-off message: an opt-out was not recorded", { clientId: to.clientId }));
    const kind = classify(failure, "at_most_once");
    if (kind === "auth") {
      const { error: markError } = await connectionFailed(db, connectionProviders([channel === "email" ? "email_provider" : "sms_provider"], settings)[0]!, code);
      if (markError) console.error("one-off message: the connection was not marked", { clientId: to.clientId });
    }
    // Task R4c-2 review n1: a refused send gives its suggestion's nonce back, so the same words sent again are still marked (and counted)
    if (kind !== "unknown" && message.aiNonce) {
      const { error: nonceError } = await db.update("messages", { ai_nonce: null }).eq("id", messageId);
      if (nonceError) console.error("one-off message: the suggestion's nonce was not given back", { code: nonceError.code, clientId: to.clientId, messageId });
    }
    // only a send that may have gone is unknown, and it is never sent again; anything else was refused, so nothing went
    return finish(db, messageId, kind === "unknown" ? "unknown" : "failed", null, kind === "auth" ? "CONNECTION_INVALID" : code);
  }
  if (footerMissing) await tellFooterMissing(db, to.clientId, Date.now()); // it went without the footer
  return finish(db, messageId, "sent", providerId, null);
}

// Task C164 (C147, C134 review M-5): the provider took the message (or may have), and recording that failed. Still a DbError for the engine,
// which keeps its claim and tries again; a member's action answers it as a lost send, so no caller lets go of what was sent.
class OutcomeNotRecorded extends DbError {}

async function finish(db: ScopedDb, messageId: number, status: "sent" | "failed" | "unknown", providerRef: string | null, code: string | null): Promise<OneOffResult> {
  const { error } = await db.rpc("message_finish", { p_message_id: messageId, p_status: status, p_provider_ref: providerRef as string, p_error_code: code as string });
  if (error) throw new (status === "failed" ? DbError : OutcomeNotRecorded)("record the message", error.code);
  if (status === "sent") return { ok: true, status: providerRef === "demo" ? "demo" : "sent", messageId };
  if (status === "unknown") return refused("SEND_UNKNOWN", { key: code ?? undefined, messageId });
  return code === "CONNECTION_INVALID" || code === "TEXT_TOO_LONG" ? refused(code) : refused("SEND_FAILED", { key: code ?? undefined });
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const MESSAGE_WORDS: Record<string, string> = {
  CONNECTION_MISSING: "No account is connected to send this. An owner can connect one in Settings, Connections.",
  CONNECTION_INVALID: "The account that sends this needs to be connected again. An owner can do it in Settings, Connections.",
  ALREADY_FAILED: "This message was not sent. Close the form and open it again to send a new one.",
};

/** Ruling EN968: a funding text that reads as an offer, with what tripped it (fix round 2, re-review M3: the gate's first match). */
export const fundingOfferWords = (match?: string | null): string =>
  `Send offers and amounts by email, not text.${match ? ` (It mentions "${match}".)` : ""}`;

/** A refused one-off message in words, with the email offer for a text. */
export function oneOffWords(result: Extract<OneOffResult, { ok: false }>, channel: Channel, timeZone: string): string {
  const what = channel === "sms" ? "text" : "email";
  let words: string;
  if (result.code === "SEND_UNKNOWN") words = `It is not known whether the ${what} was sent${result.key ? ` (${reasonText(result.key)})` : ""}. Ask the contact before you send it again.`;
  else if (result.code === "FUNDING_TEXT_OFFER") words = fundingOfferWords(result.key);
  else if (Object.hasOwn(MESSAGE_WORDS, result.code)) words = MESSAGE_WORDS[result.code]!;
  else if (result.code === "NO_CONSENT") words = `This contact has not agreed to ${channel === "sms" ? "texts" : "email"}.`;
  else if (result.until) words = `${capital(reasonText(result.code))}, so it cannot go now. It can go ${formatDateTime(result.until, timeZone)}.`;
  else if (result.key && (result.code === "MISSING_VALUE" || result.code === "UNKNOWN_PLACEHOLDER")) words = `${capital(reasonText(result.code))}: {{${result.key}}}.`;
  else if (result.code === "SEND_FAILED") words = `The ${what} was not sent: ${reasonText(result.key)}.`;
  else if (result.key && (result.code === "COPY_DND" || result.code === "COPY_OPTED_OUT")) words = `${capital(reasonText(result.code))}: ${result.key}. Take it out of CC and BCC.`; // EN279
  else words = `${capital(reasonText(result.code))}.`;
  return result.emailInstead ? `${words} Send it by email instead?` : words;
}

/** sendOneOff as a server action's answer: the message's id and status, or the refusal in words (a database failure as dbFailure says). */
export async function oneOffAction(db: ScopedDb, to: Recipient, message: OneOff): Promise<ActionResult<{ message_id: number; status: string }>> {
  let result: OneOffResult;
  try {
    result = await sendOneOff(db, to, message);
  } catch (error) {
    if (error instanceof OutcomeNotRecorded) return answer(refused("SEND_UNKNOWN"), message.channel, to.client.timezone);
    if (error instanceof DbError) return dbFailure({ code: error.code }, "send the message").result;
    throw error;
  }
  if (result.ok) return { ok: true, data: { message_id: result.messageId, status: result.status } };
  return answer(result, message.channel, to.client.timezone);
}

// consent (Ruling EN968): a text refused for want of text consent, so the composer offers "They agreed to texts"
const answer = (result: Extract<OneOffResult, { ok: false }>, channel: Channel, timeZone: string) => ({
  ok: false as const,
  error: oneOffWords(result, channel, timeZone),
  ...(result.emailInstead && { emailInstead: true }),
  ...(result.code === "NO_CONSENT" && channel === "sms" && { consent: true }),
});
