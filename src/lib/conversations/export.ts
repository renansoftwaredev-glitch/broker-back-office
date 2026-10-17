// "Export conversation (CSV)" (Task R4a-3; GHL-PARITY E17): one conversation's texts, emails, calls and internal notes as rows, oldest
// first. Pure: the export route and the tests build the same rows; the route writes them with the invoice export's csvText, whose cells
// never start with a formula. The bodies are as stored (masked).
import { formatPhone } from "@/lib/contacts/phone";
import { cityOf, isoToWallClock } from "@/lib/time";
import { NOTE_WORDS } from "./notes";
import { deliveryWords } from "./status";
import { callPreview, type CallFacts } from "./words";

/** At most this many entries [A] (the newest); the file's last line says so when there were more. */
export const EXPORT_CAP = 10_000;

export type ExportEntry = { at: string } & (
  | {
      kind: "message";
      channel: "sms" | "email";
      direction: "in" | "out";
      status: string;
      error_code: string | null;
      subject: string | null;
      body: string | null;
      sentBy: string | null; // the member's email (or "someone no longer on this client"); none: a workflow or the app sent it
      clientNumber: string | null;
    }
  | ({ kind: "call" } & CallFacts)
  | { kind: "note"; author: string; body: string; deleted: boolean; edited: boolean }
);

type Context = { timeZone: string; business: string; contact: { name: string; phone: string | null; email: string | null }; capped?: boolean };

const HEADER = (timeZone: string) => [`Date and time (${cityOf(timeZone)} time)`, "Direction", "Channel", "From", "To", "Status", "Subject", "Text", "Who sent it"];
const CAPPED = `This export stopped at the newest ${EXPORT_CAP.toLocaleString("en-US")} entries. Older ones are not in it.`;

export function exportRows(entries: ExportEntry[], { timeZone, business, contact, capped = false }: Context): string[][] {
  const when = (iso: string) => isoToWallClock(iso, timeZone).replace("T", " ");
  const rows = entries.map((e): string[] => {
    if (e.kind === "note") {
      const status = e.edited ? `${NOTE_WORDS.internal}, ${NOTE_WORDS.edited}` : NOTE_WORDS.internal;
      return [when(e.at), NOTE_WORDS.internal, NOTE_WORDS.tab, e.author, "", status, "", e.deleted ? NOTE_WORDS.deleted : e.body, e.author];
    }
    if (e.kind === "call") {
      const theirs = formatPhone(contact.phone);
      const [from, to] = e.direction === "in" ? [theirs, business] : [business, theirs];
      const answered = e.answered === true ? "Answered" : e.answered === false ? "Not answered" : "In progress";
      return [when(e.at), e.direction === "in" ? "Incoming" : "Outgoing", "Call", from, to, answered, "", callPreview(e), e.direction === "in" ? contact.name : ""];
    }
    const theirs = e.channel === "email" ? (contact.email ?? "") : formatPhone(contact.phone);
    const ours = e.channel === "sms" && e.clientNumber ? formatPhone(e.clientNumber) : business;
    const [from, to] = e.direction === "in" ? [theirs, ours] : [ours, theirs];
    const who = e.direction === "in" ? contact.name : (e.sentBy ?? "Automated");
    const status = e.direction === "in" ? "Received" : (deliveryWords(e) ?? e.status);
    return [when(e.at), e.direction === "in" ? "Incoming" : "Outgoing", e.channel === "email" ? "Email" : "Text", from, to, status, e.subject ?? "", e.body ?? "", who];
  });
  return [HEADER(timeZone), ...rows, ...(capped ? [[CAPPED]] : [])];
}

// fix round 1, M-4: the thread's menu fetches the file, so a refusal is said in the inbox (its alert) and never replaces the page
export const EXPORT_WORDS = {
  notFound: "This conversation was not found. Open the inbox again.",
  notAllowed: "The export could not start from this page. Reload it and try again.",
  signIn: "Your session has ended. Sign in again, then export the conversation.",
  failed: "Could not export the conversation. Please try again.",
} as const;

/** What a refused export says: the route's own plain words when it sent short ones, else words for its status. */
export function exportProblem(status: number, contentType: string, text: string): string {
  if (status === 404) return EXPORT_WORDS.notFound;
  if (status === 403) return EXPORT_WORDS.notAllowed;
  if (status < 300) return EXPORT_WORDS.signIn; // a page came back instead of the file: the proxy sent the request to sign in
  return contentType.startsWith("text/plain") && text.trim() && text.length <= 200 ? text.trim() : EXPORT_WORDS.failed;
}
