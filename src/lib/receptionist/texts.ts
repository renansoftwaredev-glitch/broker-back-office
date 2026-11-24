// Task RXb-2 (spec rx-receptionist-spec.md §8.4 text_link, §10.8, §16.2; C2, I11, NI2, NI3, Nm4, Nm5): the receptionist's text on a call, its
// live executor. Code asked the question and code's yes-words judged the answer (brain.ts); here:
// 1. the yes definer records it privately (never public.consents) and names the link, after the database's own checks: the
//    session live at its socket's generation, the caller verified exactly (TN-Validation-Passed-A) on the contact's own number, the number's
//    texting campaign listing phone-call sign-ups;
// 2. code builds the text (the business, one line, the link: never the model's words) and sends it through the one-off path
//    (sendOneOff: the content gate, message_begin with the call's session, the send gate, the send, message_finish) from the number the
//    call came in on, to the number the gate checked;
// 3. anything but a send (any hold or block: quiet hours, caps, consent, a refused yes, no link, a failed send): the held definer makes
//    the team task with the request, and the brain says it can't text now (NI3). Nothing is queued to send later.
// Every database call goes through the session's scopedDb, which the driver makes for the session's own client; this file never holds the
// service role (tests/unit/admin-client-guard.test.ts).
import { createHash } from "node:crypto";
import { firstSmsText } from "@/lib/automation/first-sms";
import { type Recipient, sendOneOff } from "@/lib/automation/one-off";
import { appUrl } from "@/lib/app-url";
import { changeLinks, issuePayLink } from "@/lib/booking/links";
import type { Tables } from "@/lib/database.types";
import { LINES } from "./lines";
import type { ToolRequest, ToolResult, ToolSession } from "./tools";

export type TextKind = "booking" | "reschedule" | "pay";
const WORDS: Record<TextKind, string> = {
  booking: "here is the booking page you asked for",
  reschedule: "here is the link to change your visit",
  pay: "here is the secure link to pay for your visit",
};
/** The text code sends: the business, one line, the link. sendOneOff adds the STOP line to the contact's first text. */
export const textBody = (kind: TextKind, business: string, link: string) => `${business}: ${WORDS[kind]}: ${link}`;
/** What a first text looks like, for the public page the texting campaign cites (§10.8). */
export const TEXT_SAMPLE = (business: string) => firstSmsText(textBody("booking", business, "[link]"), business);

type Begun = { contact_id: number; from: string; business: string; timezone: string; pack_key: string | null; demo: boolean; path: string | null; appointment_id: number | null };

// one message per call, link and service, whoever runs the request again (a driver's retry): message_begin answers the first instead
function requestIdOf(session: string, kind: TextKind, service: number | null): string {
  const h = createHash("sha256").update(`receptionist-text:${session}:${kind}:${service ?? ""}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16]!, 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const codeOf = (error: { code?: string } | null | undefined) => (/^RC\d{3}$/.test(error?.code ?? "") ? error!.code! : "db_error");

async function linkOf(begun: Begun, kind: TextKind, session: ToolSession): Promise<string | null> {
  if (kind === "booking") return begun.path ? appUrl(begun.path) : null;
  if (begun.appointment_id === null) return null;
  return kind === "reschedule" ? (await changeLinks(session.db, session.clientId, begun.appointment_id)).reschedule : issuePayLink(session.db, session.clientId, begun.appointment_id);
}

/** text_link, live: sent, or held with the team's task (sent false); the call ended, or no task could be made: the database's code. */
export async function textLink(request: Extract<ToolRequest, { name: "text_link" }>, session: ToolSession): Promise<ToolResult> {
  const kind = request.input.kind;
  const service = kind === "booking" ? (request.serviceId ?? null) : null;
  const call = { p_session: session.sessionId, p_gen: session.gen };
  const held = async (): Promise<ToolResult> => {
    try {
      const task = await session.db.rpc("receptionist_text_held", { ...call, p_kind: kind, p_service: service as number });
      return task.error ? { ok: false, code: codeOf(task.error) } : { ok: true, sent: false };
    } catch {
      return { ok: false, code: "db_error" };
    }
  };
  try {
    const begin = await session.db.rpc("receptionist_text_begin", { ...call, p_kind: kind, p_service: service as number, p_question: LINES.textConsent, p_answer: request.value ?? "" });
    if (begin.error) return begin.error.code === "RC023" ? { ok: false, code: "RC023" } : held();
    const begun = begin.data as unknown as Begun;
    const link = await linkOf(begun, kind, session);
    if (!link) return held();
    const settings = await session.db.select("messaging_settings", "*").maybeSingle();
    // EN559 K1: the sender is picked from these settings, so they too must say the called number's own account (RC029 checked it at the yes;
    // texting switched to another account since would send the text from another number)
    if (settings.error || (settings.data as { sms_provider?: unknown } | null)?.sms_provider !== "twilio") return held();
    const to: Recipient = {
      clientId: session.clientId,
      contactId: begun.contact_id,
      client: { name: begun.business, timezone: begun.timezone, booking_url: null, review_url: null, pack_key: begun.pack_key, demo: begun.demo },
      contact: { first_name: null, last_name: null, email: null }, // no email instead: the caller asked for a text
      location: null,
      settings: (settings.data ?? null) as Tables<"messaging_settings"> | null,
    };
    const sent = await sendOneOff(session.db, to, {
      channel: "sms",
      subject: "",
      body: textBody(kind, begun.business, link),
      requestId: requestIdOf(session.sessionId, kind, service),
      userId: null,
      rendered: true, // code's own words: no placeholders
      sendAnyway: true, // the caller asked for it now: a closed day does not hold it; quiet hours, consent and caps still do
      from: begun.from, // Nm4: the number the call came in on
      receptionistSession: session.sessionId,
    });
    return sent.ok ? { ok: true, sent: true } : held();
  } catch {
    return held(); // a link that cannot be made, a database or provider failure: nothing is promised
  }
}
