// A funding or credit-repair client's message to its customer, queued by F's queueClientMessage (src/lib/funding/templates.ts) and sent by
// the engine's tick (engine Task 72). The order (EF7): F's claims check on the template and the staff-typed values (messageProblems, never
// on the rendered text, so a contact named "Claude" still gets it), then renderTemplate with the business and the first name from the
// records, then the one-off send (one-off.ts: the content gate on the rendered text, message_begin and the send gate, the send,
// message_finish and the timeline line). A text first when the contact has a phone (gate 2a: the provider (GoHighLevel, or for funding Twilio
// too, Ruling EN962), the message's content
// class, a contact with a deal); a hold waits for the gate's time (quiet hours, closed days, caps); a refused text goes by email; when
// neither can go the message becomes the same "Send the client: ..." task F gives staff. A lost outcome counts as sent and never goes again.
// Task F1-1 (funding spec §9, §10): both tries carry the row's template key, which the send gate reads for a funding client (a text only
// for status_update and appointment_reminder, else the email). The email's footer is sendOneOff's (Ruling EN650: one footer per email).
// Task F1-2a (funding spec §15.5, R3, R4): the two system emails (application_continue, link_new), which only their service-role definers
// queue (approval 'system', with the link): the send adds a token row for the link (reason continue or new_link, which pushes the link's
// expiry), fills {link} with that token's address (never stored: the stored copy reads "[your link]"), and goes by email only, with the
// footer, through the gate. A link turned off since it was queued sends nothing (the task, LINK_OFF).
// Task F1-2b (funding spec §15.2, §15.3, I15, FN003): the same path for person-approved messages (client_message_approve): a {link} template
// goes only with a person's approval and its link (else the task, FN003, as the table's check says). At send it reads what the message asks
// for now (client_message_items) and skips itself (no send, no token, no task) once every item is received or accepted, the link was turned
// off, the deal closed or a newer approval replaced it; else it fills {missing}, {total} and {stip} from those items (claims-checked as typed
// values), adds a token row for the link (reason email), fills {link} with it and goes by email only, with the footer, through the gate.
// Task F2-A0 (funding spec §5.2 h, G5): an offer email (renewal_ready, growth_steps; person-approved, no link) goes by email only, as
// marketing: the gate asks the contact's email marketing consent, and sendOneOff adds the unsubscribe line and refuses it without the footer.
import "server-only";
import { createHash } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { type OneOff, type OneOffResult, type Recipient, sendOneOff } from "@/lib/automation/one-off";
import { DbError } from "@/lib/automation/errors";
import type { Providers } from "@/lib/automation/run";
import type { ClientFacts } from "@/lib/automation/step";
import type { Tables } from "@/lib/database.types";
import { claimProblems } from "@/lib/funding/claims";
import { CLIENT_TEMPLATES, isFormattedWhen, isPlainName, isSystemTemplate, messageProblems, renderTemplate, type TemplateKey } from "@/lib/funding/templates";
import { newLinkToken } from "@/lib/proposals/token";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { documentLinkPath } from "@/lib/vault/link";

// the values the send fills from the records, whatever the row holds
const RECORD_FILLED = new Set(["business", "first_name"]);

export type ClientMessageOutcome = "sent" | "held" | "task" | "skipped";
type Row = Tables<"client_messages">;

// What a person-approved message asks for, read at send (client_message_items).
export type MessageItems = { link_off: boolean; deal_open: boolean; replaced: boolean; items: { item_key: string | null; title: string | null; status: string }[] };
const GIVEN = new Set(["received", "accepted", "done"]); // I15: received counts, so a reminder never goes after the upload

/** Whether an approved {link} message still goes, and the values it fills at send; else why it skips itself (I15). */
export function approvedState(template: TemplateKey, facts: MessageItems): { skip: string } | { values: Record<string, string> } {
  // F2-A0 (funding spec §5.2 h): the two offer emails go on a won or lost deal and ask for no item. Fix round 1 (EN882, M2): they carry no
  // link, so the send never reads their items or calls this today; the rule is kept here, with the other skips, for when one does
  const offer = CLIENT_TEMPLATES[template].content_class === "offer";
  if (facts.link_off) return { skip: "LINK_OFF" };
  if (!facts.deal_open && !offer) return { skip: "DEAL_CLOSED" };
  if (facts.replaced) return { skip: "REPLACED" };
  if (template === "offer_ready" || offer) return { values: {} }; // an offer asks for no item
  if (facts.items.length === 0) return { skip: "NOTHING_ASKED" };
  const open = facts.items.filter((i) => !GIVEN.has(i.status));
  if (open.length === 0) return { skip: "RECEIVED" };
  if (template === "documents_missing") return { values: { missing: String(open.length), total: String(facts.items.length) } };
  // the titles still open, and how many (fix round 1, concern 4: "2 more items", never "one more item")
  if (template === "stip_requested") return { values: { stip: open.map((i) => i.title ?? "").join(", "), count: String(open.length) } };
  return { values: {} };
}

// One message per row and channel, whichever tick sends it: message_begin answers an earlier request instead of sending again.
function requestId(row: Row, channel: "sms" | "email"): string {
  const h = createHash("sha256").update(`client-message:${row.client_id}:${row.id}:${channel}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16]!, 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const strings = (values: unknown): Record<string, string> =>
  typeof values === "object" && values !== null && !Array.isArray(values)
    ? Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    : {};

/** Sends one claimed message (or holds it, or makes the task) and records the outcome under the claim's lease. */
export async function sendClientMessage(
  ctx: { db: ScopedDb; providers: Providers; client: ClientFacts & { demo: boolean } },
  row: Row,
): Promise<ClientMessageOutcome> {
  const { db, providers, client } = ctx;
  async function done(status: ClientMessageOutcome, messageId: number | null, reason: string | null, until?: string): Promise<ClientMessageOutcome> {
    const { error } = await db.rpc("client_message_done", {
      p_id: row.id,
      p_lock: row.locked_until!,
      p_status: status,
      // the generated types call every argument required; these may be null
      p_message_id: messageId as number,
      p_reason: reason as string,
      p_until: until,
    });
    if (error) throw new DbError("record the client message", error.code);
    return status;
  }

  if (!Object.hasOwn(CLIENT_TEMPLATES, row.template)) return done("task", null, "UNKNOWN_TEMPLATE");
  const template = row.template as TemplateKey;
  const system = isSystemTemplate(template);
  const linked = CLIENT_TEMPLATES[template].body.includes("{link}");
  if (system && (row.approval !== "system" || row.link_id === null)) return done("task", null, "NOT_SYSTEM"); // never a person's (I16)
  if (linked && !system && (row.approval !== "person" || row.approved_at === null || row.link_id === null)) return done("task", null, "FN003");
  let values = strings(row.values);
  if (linked && !system) {
    const { data, error } = await db.rpc("client_message_items", { p_id: row.id });
    if (error) throw new DbError("read what the message asks for", error.code);
    const state = approvedState(template, data as MessageItems);
    if ("skip" in state) return done("skipped", null, state.skip);
    values = { ...values, ...state.values };
  }
  // review m4: every value in the row is checked too (a member can call client_message_queue directly), except the two the records fill
  // below; still never the rendered text (EF7)
  const typed = Object.entries(values).flatMap(([name, value]) => (RECORD_FILLED.has(name) ? [] : [value]));
  if (messageProblems(template, values).length > 0 || typed.some((value) => claimProblems(value).length > 0)) return done("task", null, "CLIENT_COPY_CLAIM");

  const { data: contact, error } = await db.select("contacts", "first_name, last_name, email, phone").eq("id", row.contact_id).maybeSingle();
  if (error) throw new DbError("read the contact", error.code);
  if (!contact) return done("task", null, "NO_CONTACT");
  const person = contact as { first_name: string | null; last_name: string | null; email: string | null; phone: string | null };
  // Task F2-G fix round 1 (EN887, I4): an offer email goes by email or not at all (funding is never offered by text, nor by a person's
  // other way), so a contact with no address skips it with its reason, never the staff task to reach them another way
  if (CLIENT_TEMPLATES[template].content_class === "offer" && !person.email?.trim()) return done("skipped", null, "NO_EMAIL");
  // the message's own token for its link (R3: the token pushes the link's expiry), made here and seen only in the email's address
  let link: string | null = null;
  if (linked) {
    const { token, hash } = newLinkToken();
    const reason = template === "application_continue" ? "continue" : template === "link_new" ? "new_link" : "email";
    const { error: tokenError } = await db.rpc("link_token_add", { p_link_id: row.link_id!, p_token_hash: hash, p_reason: reason });
    if (tokenError?.code === "22023") return system ? done("task", null, "LINK_OFF") : done("skipped", null, "LINK_OFF");
    if (tokenError) throw new DbError("add the link's token", tokenError.code);
    link = appUrl(documentLinkPath(token));
  }
  let text: { subject: string; body: string };
  try {
    // A system email goes on a stranger's word (the online application, EN662), so it greets the first name only when it is a plain name,
    // as texts do (EN655), else "Hi there," (EN665 R-I1). The only other values it carries are the client's own name and the link it made.
    const name = person.first_name?.trim() ?? "";
    const firstName = system ? (isPlainName(name) ? name : "there") : name;
    text = renderTemplate(template, { ...values, business: client.name, first_name: firstName, ...(link && { link }) });
  } catch {
    return done("task", null, "MISSING_VALUE");
  }

  const to: Recipient = {
    clientId: row.client_id,
    contactId: row.contact_id,
    client: { name: client.name, timezone: client.timezone, booking_url: client.bookingUrl, review_url: client.reviewUrl, pack_key: client.packKey, demo: client.demo },
    contact: { first_name: person.first_name, last_name: person.last_name, email: person.email?.trim() || null },
    location: client.location,
    settings: client.settings,
  };
  // F2-A0 (funding spec G5): an offer email is marketing (the gate's marketing consent, the footer's FN001, the unsubscribe line), by email only
  const offer = CLIENT_TEMPLATES[template].content_class === "offer";
  const message = (channel: "sms" | "email"): OneOff => ({
    channel,
    subject: text.subject,
    body: text.body,
    requestId: requestId(row, channel),
    userId: null,
    contentClass: CLIENT_TEMPLATES[template].content_class, // review m4: the template says what the message is, never the row
    ...(offer && { purpose: "marketing" as const }),
    rendered: true,
    sendAnyway: false, // the engine's send waits for a closed day to end
    queuedTemplate: template, // the gate's funding text rule (§10): only this file sets it, from the queued row
    ...(link && { values: { link }, masked: { link: "[your link]" } }), // the stored copy never holds the token (EN153)
  });
  // the outcome of one try, or null when the next way should be tried
  const outcome = (result: OneOffResult, last: boolean): Promise<ClientMessageOutcome> | null => {
    // a send an earlier try began and never finished (still "sending") may or may not have gone (review m2)
    if (result.ok) return done("sent", result.messageId, result.status === "sending" ? "SEND_UNKNOWN" : null);
    if (result.code === "SEND_UNKNOWN") return done("sent", result.messageId ?? null, "SEND_UNKNOWN"); // it may have gone: never sent again
    // a text whose contact's zone is unknown would be held a day at a time for good: the email goes instead
    if (result.until && result.code !== "ZONE_NEEDED") return done("held", null, result.code, result.until);
    return last ? done("task", null, result.code) : null;
  };

  // Fix round 1 (EN652, review I1): a reminder is texted only when its typed {when} is formatDateTime's time; fix round 2 (EN655, R-I1):
  // any text only when the contact's first name, which any member types, is a plain name. Anything else goes by email
  const textable = isPlainName(person.first_name?.trim() ?? "") && (template !== "appointment_reminder" || isFormattedWhen(values.when ?? ""));
  if (person.phone && textable && !linked && !offer) { // a message with the link, or an offer, goes by email only (§10, §15.5, F2 G5)
    const texted = outcome(await sendOneOff(db, to, message("sms"), { sms: providers.sms }), false);
    if (texted) return texted;
  }
  return outcome(await sendOneOff(db, to, message("email"), { email: providers.email }), true)!;
}
