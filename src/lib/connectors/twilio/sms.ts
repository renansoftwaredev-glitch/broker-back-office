// "Send a text" through the client's own Twilio account (engine Task 27), and a text's delivery as Twilio reports it. A text goes through
// the client's Messaging Service with a status address that carries our message id only (EF14). At most once: Twilio's Messages create
// takes no idempotency key (task-27-verify.md row 45), so a lost answer stays unknown and is never sent again (step.ts).
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { SmsSender } from "@/lib/connectors/sms";
import { appUrl } from "@/lib/app-url";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { asHold, twilioCall, twilioCredentials } from "./client";

/** The address Twilio posts a text's status to: our message id only, no contact data (EF14). The route signs over exactly this. */
export const statusCallbackUrl = (messageId: number) => appUrl(`/api/hooks/twilio/status?m=${messageId}`);

/** The sender for the client of `db`: its connected Twilio account and Messaging Service. */
export function twilioSender(db: ScopedDb): SmsSender {
  return {
    async send({ to, body, messageId, from }) {
      let callback: string;
      try {
        callback = statusCallbackUrl(messageId);
      } catch {
        throw new ProviderError("APP_URL_MISSING", null, false, null); // nothing sent: the ladder, never unknown
      }
      const { auth, serviceSid, shared } = await twilioCredentials(db);
      if (!serviceSid) throw new ProviderError("TWILIO_NOT_CONNECTED", 401, false, null);
      // F2-O (EN964; fix round 1, review I1): a shared service's pool holds the other app's numbers (GoHighLevel's) too, so a text there goes
      // only from one of the client's own numbers (ownSender); with none, nothing is sent (21704 is Twilio's "no phone numbers" on the service).
      // The number it goes from is recorded on the message when it is not the one asked for, so the thread and the composer say it truly
      const sender = shared ? await ownSender(db, messageId, from) : from;
      if (shared && !sender) throw new ProviderError("TWILIO_21704", 400, false, null);
      if (shared && sender !== from) {
        const noted = await db.update("messages", { client_number: sender }).eq("id", messageId);
        if (noted.error) console.error("twilio: the text's number was not recorded", { code: noted.error.code, messageId });
      }
      const answer = await twilioCall<{ sid?: unknown }>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/Messages.json`, {
        method: "POST",
        // a From from the service's own sender pool picks that number (Task R4a-2); without one Twilio picks
        form: { MessagingServiceSid: serviceSid, ...(sender && { From: sender }), To: to, Body: body, StatusCallback: callback },
      }).catch((error: unknown) => {
        throw asHold(error);
      });
      if (typeof answer.sid !== "string" || !/^(SM|MM)[0-9a-f]{32}$/.test(answer.sid)) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
      return { providerId: answer.sid };
    },
  };
}

// The number a text on a shared service goes from (fix round 1, I1): the one asked for while it is still the client's (a scheduled text's
// number may have moved back to GoHighLevel since), else the number of the person who sent it, else the one the contact last texted with
// (an answer comes from where they texted), else the client's default (its oldest when none is); undefined when the client has none.
async function ownSender(db: ScopedDb, messageId: number, asked: string | undefined): Promise<string | undefined> {
  const failed = (code: string | undefined) => new ProviderError(`DB_${code ?? "unknown"}`.slice(0, 64), null, false, null);
  const [numbers, message] = await Promise.all([
    db.select("phone_numbers", "e164, member_user_id").eq("provider", "twilio").order("is_default", { ascending: false }).order("created_at").order("id"),
    db.select("messages", "contact_id, sent_by").eq("id", messageId).maybeSingle(),
  ]);
  if (numbers.error) throw failed(numbers.error.code);
  if (message.error) throw failed(message.error.code);
  const mine = (numbers.data ?? []) as { e164: string; member_user_id: string | null }[];
  const has = (e164: string | null | undefined): e164 is string => !!e164 && mine.some((n) => n.e164 === e164);
  if (has(asked)) return asked;
  const m = message.data as { contact_id: number | null; sent_by: string | null } | null;
  const own = m?.sent_by ? mine.find((n) => n.member_user_id === m.sent_by)?.e164 : undefined;
  if (own) return own;
  if (m?.contact_id) {
    const last = await db
      .select("messages", "client_number")
      .eq("contact_id", m.contact_id)
      .eq("channel", "sms")
      .not("client_number", "is", null)
      .neq("id", messageId)
      .order("created_at", { ascending: false })
      .limit(10);
    if (last.error) throw failed(last.error.code);
    const hit = ((last.data ?? []) as { client_number: string | null }[]).map((r) => r.client_number).find(has);
    if (hit) return hit;
  }
  return mine[0]?.e164;
}

// A text's status only moves forward (EN115: callbacks arrive out of order): sending → sent → delivered or failed, never back.
const RANK: Record<string, number> = { sending: 0, sent: 1, delivered: 2, failed: 2 };
// Twilio's statuses (row 46) as ours; the others (accepted, queued, scheduled, receiving…) say nothing new.
const OURS: Record<string, string> = { sent: "sent", delivered: "delivered", undelivered: "failed", failed: "failed" };

export type TrackedMessage = { id: number; status: string; contact_id: number | null };

/**
 * Applies Twilio's status for one of the client's messages, forward only; true when it changed the row. A failure keeps Twilio's code
 * (TWILIO_<ErrorCode>; 30034, an unregistered number, among them). 21610 (the recipient opted out at the carrier, Task 28's research:
 * it can come here instead of on the send) records the opt-out too (carry 15; Task 28: the number's suppression).
 */
export async function applyTwilioStatus(db: ScopedDb, message: TrackedMessage, twilioStatus: string, errorCode: string | null, to: string | null = null): Promise<boolean> {
  const status = OURS[twilioStatus];
  if (!status || !(message.status in RANK) || RANK[status]! <= RANK[message.status]!) return false;
  const code = status === "failed" && errorCode && /^[0-9]{1,6}$/.test(errorCode) ? `TWILIO_${errorCode}` : null;
  // the opt-out first (review M3): if it cannot be recorded this throws before the message moves, so a later callback or the daily re-check
  // (which only read messages still at "sent") can record both; an insert is safe to repeat
  if (code === "TWILIO_21610" && message.contact_id !== null) await recordCarrierOptOut(db, message.contact_id, to);
  const { data, error } = await db
    .update("messages", { status, error_code: code })
    .eq("id", message.id)
    .eq("status", message.status) // nobody moved it meanwhile
    .select("id");
  if (error) throw new DbError("record the text's status", error.code);
  return !!data?.length;
}

/**
 * The number a text went to opted out at the carrier (Twilio's 21610, AE B4 #7): the client's suppression of that number and a revoked
 * SMS consent for both purposes on every contact with it (sms_opt_out, Task 28), so the gate blocks them. `to` is the number Twilio refused
 * (the send's gate-checked address, or the callback's signed To); without one, the contact's number now. With no number at all, the
 * contact's own texts are still revoked (review M1). Safe to repeat.
 */
export async function recordCarrierOptOut(db: ScopedDb, contactId: number, to: string | null): Promise<void> {
  let phone = to && /^\+[1-9]\d{1,14}$/.test(to) ? to : null;
  if (!phone) {
    const contact = await db.select("contacts", "phone").eq("id", contactId).maybeSingle();
    if (contact.error) throw new DbError("read the contact's number", contact.error.code);
    phone = (contact.data as { phone: string | null } | null)?.phone ?? null;
  }
  if (phone) {
    const { error } = await db.rpc("sms_opt_out", { p_phone: phone, p_source: "21610" });
    if (error) throw new DbError("record the opt-out", error.code);
    return;
  }
  const row = { contact_id: contactId, channel: "sms", status: "revoked", source: "carrier_opt_out", evidence: "Twilio error 21610" };
  const { error } = await db.insert("consents", [
    { ...row, purpose: "marketing" },
    { ...row, purpose: "transactional" },
  ]);
  if (error) throw new DbError("record the opt-out", error.code);
}
