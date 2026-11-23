// Inbound texts, whatever provider carried them (engine Task 28; Twilio here, Telnyx Task 59 and GoHighLevel Task 70 call it too): an
// opt-out is honoured at once (the suppression and revoked consents, before the next tick), START lifts one, anything else is a reply
// that resumes or stops runs. How a text is read: task-28-verify.md (rows 2, 3, 11-14, 35, 43-45) and Rulings EN118 to EN121.
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { SETTLE_SECONDS } from "@/lib/conversations/autopilot-rules";
import { normalizePhone } from "@/lib/contacts/phone";
import { prepareImportRows } from "@/lib/contacts/prepare-import";
import type { Json } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { smsSenderFor } from "./sms";

/** Twilio's eight opt-out keywords (verify row 2), any case. Twilio blocks the number and replies to each by itself, free (rows 1, 5, 6). */
export const OPT_OUT_KEYWORDS = ["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout"] as const;
/** [A] Plain-language opt-outs, anywhere in a text (the build's own list, not the FCC's: row 35). Twilio catches none of them. */
export const OPT_OUT_PHRASES = [
  "stop texting",
  "stop messaging",
  "stop texts",
  "stop messages",
  "stop sending",
  "stop the texts",
  "stop all texts",
  "stop sending me texts",
  "remove me",
  "unsubscribe me",
  "do not text",
  "don't text",
  "take me off",
  "opt out",
  "no more texts",
] as const;

export type InboundClass = "opt_out_keyword" | "opt_out_phrase" | "opt_in" | "help" | "reply";
// no_number: an opt-out from a sender with no E.164 number (a short code, say): nothing could be suppressed (review M3)
export type InboundOutcome = "opt_out" | "opt_in" | "reply" | "duplicate" | "no_number";

// Case, full-width letters, punctuation and extra spaces never matter (CTIA 5.1.3, verify row 44). An apostrophe is dropped ("don't" is
// "dont"); any other punctuation separates words ("stop,please"; "Opt-out" reads as the FCC's two words "opt out", review M4).
export const normalise = (text: string) =>
  text
    .normalize("nfkc".toUpperCase()) // NFKC, written so no upper-case literal reads as an engine reason code
    .toLowerCase()
    .replace(/['‘’`]/g, "")
    .replace(/[\p{P}\p{S}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
const KEYWORDS = new Set<string>(OPT_OUT_KEYWORDS);
// [A] a text this short (filler words left out) is also read with its spaces taken out, so a keyword spelt out ("S.T.O.P") or broken
// ("un-subscribe") counts as an opt-out
const COLLAPSE_MAX_LETTERS = 12;
const PHRASES = OPT_OUT_PHRASES.map(normalise);
const E164 = /^\+[1-9]\d{1,14}$/;
const OPT_IN = new Set(["start", "yes", "unstop"]);
const HELP = new Set(["help", "info"]);
// [A] words that leave a keyword an opt-out ("STOP PLEASE", "end it", "stop now thank you"); any other word makes it a sentence (EN118)
const FILLER = new Set(["please", "pls", "plz", "now", "thanks", "thank", "you", "thx", "it", "me", "all"]);

/**
 * How a text is read (EN118). With Twilio's `OptOutType` (only when the client turned Advanced Opt-Out on, row 19) Twilio already matched
 * and replied, so it is trusted. Otherwise: one keyword alone is opt_out_keyword; a keyword spelt out or broken in a short text, keywords
 * with only polite filler, "no more", or a phrase anywhere is opt_out_phrase (Twilio's whole-message one-word matcher misses them, so
 * Trifecta sends the one confirmation); START/YES/UNSTOP alone is opt_in (it acts only when there is a suppression to lift, EN120); HELP/INFO alone
 * is help (Twilio answers it); anything else, a keyword inside an ordinary sentence ("Stop by at 3") included, is a reply.
 */
export function classifyInbound(body: string, optOutType?: string | null): InboundClass {
  const twilio = optOutType?.toLowerCase(); // START, STOP or HELP (row 19)
  if (twilio === "stop") return "opt_out_keyword";
  if (twilio === "start") return "opt_in";
  if (twilio === "help") return "help";
  const text = normalise(body);
  if (KEYWORDS.has(text)) return "opt_out_keyword";
  if (OPT_IN.has(text)) return "opt_in";
  if (HELP.has(text)) return "help";
  const core = text.split(" ").filter((word) => word && !FILLER.has(word));
  const collapsed = core.join("");
  if ((collapsed.match(/\p{L}/gu)?.length ?? 0) <= COLLAPSE_MAX_LETTERS && KEYWORDS.has(collapsed)) return "opt_out_phrase";
  if ((core.length > 0 && core.every((word) => KEYWORDS.has(word))) || core.join(" ") === "no more") return "opt_out_phrase";
  if (PHRASES.some((phrase) => ` ${text} `.includes(` ${phrase} `))) return "opt_out_phrase";
  return "reply";
}

// Task 30: the reminder's "Reply C to confirm or R to reschedule" [A]. Only the one letter alone, read like every other text (normalise),
// so "C please" or "R 3pm" is a reply a person reads.
const REMINDER_KEYWORDS = { c: "confirm", r: "reschedule" } as const;
export type ReminderKeyword = (typeof REMINDER_KEYWORDS)[keyof typeof REMINDER_KEYWORDS];
export const reminderKeyword = (body: string): ReminderKeyword | null => (Object.hasOwn(REMINDER_KEYWORDS, normalise(body)) ? REMINDER_KEYWORDS[normalise(body) as keyof typeof REMINDER_KEYWORDS] : null);
/** [A] A C or R read later than this after it was received (a poll catching up) is a plain reply: the visit may have moved since. */
export const REMINDER_READ_WITHIN_MS = 24 * 60 * 60_000;

/** The one opt-out confirmation (FCC 64.1200(a)(12), CTIA 5.1.3): who it is from, what happens, how to undo it; nothing else. */
export const optOutConfirmation = (business: string) => `${business}: you will not get any more texts from us. Reply START to get them again.`;

export type InboundText = {
  provider: "twilio" | "telnyx" | "ghl";
  from: string;
  /** The client's number it came in on (Twilio's To), kept so the composer answers from it (Task R4a-2); providers without one leave it out. */
  to?: string;
  body: string;
  providerId: string;
  /** Twilio's OptOutType (START, STOP or HELP) when Twilio matched the text itself; providers without one leave it out. */
  optOutType?: string | null;
  /** When the text reached the provider (ISO 8601): a route passes now, a poll the provider's own time (GoHighLevel's dateAdded). */
  receivedAt: string;
};

// [A] An opt-out confirmation goes out only while the opt-out is this fresh (Task 70 review I1): a poll that catches up on texts hours or
// days old records them, and a "you will not get any more texts" that late would read as one more unwanted text.
export const CONFIRM_WITHIN_MS = 4 * 60_000;
// [A] Task R4c-2: a text is answered by Auto-pilot (or gets a suggestion) only while it is this fresh; a poll catching up never starts one
export const AI_REPLY_WITHIN_MS = 10 * 60_000;

/**
 * One inbound text for the client of `db`. In order: an opt-out is recorded first (it must never be lost, whatever fails after); the
 * contact with that number is found or made (a new lead, source "Text message", fill-only import as a CSV row is cleaned, EF19); the
 * text is stored (its body redacted by Task 5's trigger), and a text already stored (provider, provider id) is a duplicate that does
 * nothing more; then an opt-out gets its one confirmation when it made the suppression active and either was a phrase, or the client
 * turned `stop_confirmation` on and Twilio did not say it answered; START lifts an active suppression (else it is a reply, EN120); a reply
 * queues message.replied (HELP queues nothing). A client in Deleted (EN100, EN109) gets its opt-outs recorded and nothing else. A
 * number libphonenumber does not accept is still used when it is E.164 (review M3); with none, an opt-out is logged by code only.
 */
export async function handleInboundSms(db: ScopedDb, input: InboundText, client: { id: number; name: string; deleted: boolean }): Promise<InboundOutcome> {
  const kind = classifyInbound(input.body, input.optOutType);
  const optOut = kind === "opt_out_keyword" || kind === "opt_out_phrase";
  const phone = normalizePhone(input.from) ?? (E164.test(input.from) ? input.from : null);
  if (optOut && !phone) console.error("inbound opt-out without a number", { code: "OPT_OUT_NO_NUMBER", clientId: client.id });
  let suppressed = false;
  if (optOut && phone) {
    const result = await db.rpc("sms_opt_out", { p_phone: phone, p_source: kind === "opt_out_keyword" ? "stop" : "opt_out_phrase" });
    if (result.error) throw new DbError("record the opt-out", result.error.code);
    suppressed = result.data === true;
  }
  if (client.deleted) return optOut ? (phone ? "opt_out" : "no_number") : "reply";
  // Task R5c-4 fix round (EN494 I1): the checked cell of someone who works on this client (its appointment alerts and codes come from this
  // number) answers as a team member: its opt-out above and its START below are honoured; nothing else is kept (no contact, no message, no
  // event, no AI reply). EN496 R2: only when no contact of the client has that number; one that does (an owner's own booking) is read as
  // that contact, as before, and makes no new lead
  const known = phone ? await db.select("contacts", "id").eq("phone", phone).limit(1) : null;
  if (known?.error) throw new DbError("find the contact", known.error.code);
  if (phone && !known?.data?.length) {
    const staff = await db.rpc("staff_cell_of_client", { p_phone: phone });
    if (staff.error) throw new DbError("read whether the number is the team's", staff.error.code);
    if (staff.data === true) {
      if (optOut) return "opt_out";
      if (kind !== "opt_in") return "reply";
      const lifted = await db.rpc("sms_opt_in", { p_phone: phone });
      if (lifted.error) throw new DbError("record the opt-in", lifted.error.code);
      return lifted.data === true ? "opt_in" : "reply";
    }
  }

  const contact = phone ? await contactFor(db, phone) : null;
  const contactId = contact?.id ?? null;
  // a contact made just now for this opt-out shows it on its own record too (review M2); a repeat call changes nothing else
  if (optOut && phone && contact?.created) {
    const again = await db.rpc("sms_opt_out", { p_phone: phone, p_source: kind === "opt_out_keyword" ? "stop" : "opt_out_phrase" });
    if (again.error) throw new DbError("record the opt-out", again.error.code);
  }
  const stored = await db.insert("messages", {
    contact_id: contactId,
    channel: "sms",
    direction: "in",
    status: "received",
    provider: input.provider,
    provider_id: input.providerId,
    body: input.body,
    client_number: input.to && E164.test(input.to) ? input.to : null,
  });
  if (stored.error?.code === "23505") return "duplicate";
  if (stored.error) throw new DbError("store the text", stored.error.code);

  if (optOut && !phone) return "no_number";
  if (optOut) {
    if (suppressed && phone && (kind === "opt_out_phrase" || !input.optOutType)) {
      const age = Date.now() - Date.parse(input.receivedAt);
      if (!(age <= CONFIRM_WITHIN_MS)) console.error("opt-out confirmation not sent", { code: "CONFIRM_TOO_LATE", clientId: client.id });
      else {
        // fix round 1 (review I1): answered from the number the contact texted
        await confirm(db, client, contactId, phone, kind, input.to && E164.test(input.to) ? input.to : null).catch((error: unknown) =>
          console.error("opt-out confirmation not sent", { code: codeOf(error), clientId: client.id }),
        );
      }
    }
    return "opt_out";
  }
  if (kind === "opt_in" && phone) {
    const lifted = await db.rpc("sms_opt_in", { p_phone: phone });
    if (lifted.error) throw new DbError("record the opt-in", lifted.error.code);
    if (lifted.data === true) return "opt_in";
  }
  // F2-O (EN963): a text to a number given to a team member reaches them (never fails the text: logged by code)
  if (contactId !== null && input.provider === "twilio" && input.to && E164.test(input.to)) {
    await toMember(db, client.id, contactId, input.to, input.providerId).catch((error: unknown) =>
      console.error("inbound text: the number's member not told", { code: codeOf(error), clientId: client.id }),
    );
  }
  if (kind === "help" || contactId === null) return "reply";
  const added = await db.rpc("engine_event_add", {
    p_kind: "message.replied",
    p_source: input.provider,
    p_external_id: input.providerId,
    p_subject_type: "contact",
    p_subject_id: contactId,
    p_contact_id: contactId,
    p_payload: { match: { channel: "sms" } },
  });
  if (added.error) throw new DbError("queue the reply", added.error.code);
  // C or R to a reminder (Task 30), only after the opt-out, opt-in and help reading above, so a STOP is never one; after the reply is
  // queued, so a failure answering it never loses the reply too (fix round 1, M3)
  const keyword = reminderKeyword(input.body);
  if (keyword && Date.now() - Date.parse(input.receivedAt) <= REMINDER_READ_WITHIN_MS) await answerReminder(db, input, contactId, keyword);
  // Task R4c-2: Auto-pilot or auto-suggest answers it after the settle time, from the engine's tick (never the AI inline here); a reminder's
  // C or R is not asked for one, nor a text a poll reads late (AI_REPLY_WITHIN_MS). A failure to queue never fails the text: logged by code
  if (!keyword && Date.now() - Date.parse(input.receivedAt) <= AI_REPLY_WITHIN_MS) {
    const queued = await db.rpc("ai_reply_queue_add", { p_contact_id: contactId, p_settle_seconds: SETTLE_SECONDS });
    if (queued.error) console.error("inbound text: not queued for a reply", { code: `DB_${queued.error.code}`, clientId: client.id });
  }
  return "reply";
}

// F2-O (EN963): the team member the number is given to gets the conversation when nobody owns it yet, and an alert in the app with a link to
// it, once per text (notification_add counts the same words within 10 minutes once). Fix round 1 (review m2): only a member who still
// reaches the client (sms_number_member), so a number whose member left while its client was in Deleted tells nobody.
async function toMember(db: ScopedDb, clientId: number, contactId: number, to: string, providerId: string) {
  const found = await db.rpc("sms_number_member", { p_e164: to });
  if (found.error) throw new DbError("read the number's member", found.error.code);
  const member = found.data as string | null;
  if (!member) return;
  const owned = await db.update("contacts", { owner_user_id: member }).eq("id", contactId).is("owner_user_id", null);
  if (owned.error) throw new DbError("give the conversation to the number's member", owned.error.code);
  const conversation = await db.select("conversations", "id").eq("contact_id", contactId).maybeSingle();
  if (conversation.error) throw new DbError("find the conversation", conversation.error.code);
  const id = (conversation.data as { id: number } | null)?.id;
  const told = await db.rpc("notification_add", {
    p_user_id: member,
    p_text: `New text to your number ${to.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3")}.`,
    p_link: `/clients/${clientId}/conversations${id ? `?c=${id}` : ""}`,
    p_engine_key: `sms_in:${providerId}`,
  });
  if (told.error) throw new DbError("tell the number's member", told.error.code);
}

// The text answers the contact's first booked or confirmed appointment that was ahead when it was received (fix round 1, M4: a late read
// never answers a later visit); if that one has started since, or there is none, the text is only a reply. C confirms it (the status
// trigger emits appointment.confirmed once, and one already confirmed changes nothing); R records the wish to move it and makes a task for
// the team.
async function answerReminder(db: ScopedDb, input: InboundText, contactId: number, keyword: ReminderKeyword) {
  const next = await db
    .select("appointments", "id, opportunity_id, status, starts_at")
    .eq("contact_id", contactId)
    .in("status", ["booked", "confirmed"])
    .gt("starts_at", new Date(Date.parse(input.receivedAt)).toISOString())
    .order("starts_at")
    .limit(1)
    .maybeSingle();
  if (next.error) throw new DbError("find the appointment", next.error.code);
  const visit = next.data as { id: number; opportunity_id: number | null; status: string; starts_at: string } | null;
  if (!visit || Date.parse(visit.starts_at) <= Date.now()) return;
  if (keyword === "confirm") {
    if (visit.status === "confirmed") return;
    const confirmed = await db.update("appointments", { status: "confirmed" }).eq("id", visit.id).eq("status", "booked");
    if (confirmed.error) throw new DbError("confirm the appointment", confirmed.error.code);
    return;
  }
  const asked = await db.rpc("engine_event_add", {
    p_kind: "appointment.reschedule_requested",
    p_source: input.provider,
    p_external_id: `${input.providerId}:r`,
    p_subject_type: "appointment",
    p_subject_id: visit.id,
    p_contact_id: contactId,
    p_payload: { match: {} },
  });
  if (asked.error) throw new DbError("record the request", asked.error.code);
  const named = await db.select("contacts", "first_name").eq("id", contactId).maybeSingle();
  if (named.error) throw new DbError("read the contact", named.error.code);
  const first = (named.data as { first_name: string | null } | null)?.first_name?.trim();
  const task = await db.insert("tasks", { contact_id: contactId, opportunity_id: visit.opportunity_id, title: `Reschedule ${first || "this contact"}`, due_at: new Date().toISOString() });
  if (task.error) throw new DbError("make the task", task.error.code);
}

// The client's oldest contact with this number, else a new one: a lead (no imported_at, as a webhook lead) that starts no "Contact
// created" run (EN35: the import emits nothing), with `source` ("Text message", or "Phone call" for the voice route, Task 83).
// import_contacts matches the number again under its per-client lock, so two first texts at once make one contact. R6d-3c (C241): the
// row's `lead` makes it a lead in the import itself, so no second write can fail and leave an import that the retry finds by its number.
export async function contactFor(db: ScopedDb, phone: string, source = "Text message"): Promise<{ id: number; created: boolean } | null> {
  const found = await db.select("contacts", "id").eq("phone", phone).order("id").limit(1).maybeSingle();
  if (found.error) throw new DbError("find the contact", found.error.code);
  if (found.data) return { id: (found.data as { id: number }).id, created: false };
  const row = prepareImportRows([{ phone, source }], []).rows[0];
  if (!row?.phone) return null; // a number the contact form would refuse makes no contact
  const imported = await db.rpc("import_contacts", { p_rows: [{ ...row, lead: true }] as unknown as Json, p_fill_only: true });
  if (imported.error) throw new DbError("save the contact", imported.error.code);
  const made = imported.data?.[0];
  if (!made?.contact_id) return null;
  return { id: made.contact_id, created: made.created };
}

// The one confirmation, straight through the client's sender: it is the required answer to the opt-out, not a message the gate decides
// on (the number is suppressed now). A keyword gets one only when the client turned stop_confirmation on (EN119). Stored like any text,
// so the status callback tracks it. Its caller logs a failure by code and goes on: the opt-out is already recorded.
// ponytail: sent inside the request (Twilio waits up to 15 s, row 25); move it after the answer if sends get slow.
async function confirm(db: ScopedDb, client: { id: number; name: string }, contactId: number | null, to: string, kind: "opt_out_keyword" | "opt_out_phrase", from: string | null) {
  const read = await db.select("messaging_settings", "sms_provider, stop_confirmation").maybeSingle();
  if (read.error) throw new DbError("read the sending rules", read.error.code);
  const settings = read.data as { sms_provider: string; stop_confirmation: boolean } | null;
  if (kind === "opt_out_keyword" && !settings?.stop_confirmation) return;
  const sender = smsSenderFor(db, settings);
  if (!sender) return;
  const body = optOutConfirmation(client.name);
  const row = await db
    .insert("messages", { contact_id: contactId, channel: "sms", direction: "out", purpose: "transactional", status: "sending", provider: settings?.sms_provider ?? "twilio", body, client_number: from })
    .select("id")
    .single();
  if (row.error) throw new DbError("store the confirmation", row.error.code);
  const messageId = (row.data as { id: number }).id;
  let providerId: string;
  try {
    ({ providerId } = await sender.send({ clientId: client.id, to, body, messageId, ...(from && { from }) }));
  } catch (error) {
    // ponytail: any send failure is recorded as failed, a lost answer too (it may have gone); the status callback corrects a sent one
    const failed = await db.update("messages", { status: "failed", error_code: codeOf(error).slice(0, 64) }).eq("id", messageId);
    if (failed.error) throw new DbError("record the confirmation", failed.error.code);
    throw error;
  }
  const sent = await db.update("messages", { status: "sent", provider_id: providerId, sent_at: new Date().toISOString() }).eq("id", messageId);
  if (sent.error) throw new DbError("record the confirmation", sent.error.code);
}

const codeOf = (error: unknown) => (error instanceof ProviderError ? error.code : failureCode(error));
