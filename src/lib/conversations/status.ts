import { REASON_TEXT } from "@/lib/automation/describe";
import { laterWords } from "./compose";

// A message's delivery in words, under it in the thread (Task R4a-1): Sent, Delivered, "Failed: <why>", "Filtered by the carrier",
// "Blocked: <why>". The reasons are the run log's (REASON_TEXT), so a failure reads the same everywhere. An inbound message says nothing.
const CARRIER_FILTERED = new Set(["TWILIO_30007"]); // the carrier filtered the text as spam (Twilio 30007)
const WORDS: Record<string, string> = {
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  undelivered: "Not delivered yet (bounced for now)",
  unknown: "Not known whether it was sent",
  demo: "Demo: not sent",
};

export function deliveryWords(m: { direction: string; status: string; error_code: string | null }): string | null {
  if (m.direction === "in") return null;
  if (m.status === "failed") {
    if (m.error_code && CARRIER_FILTERED.has(m.error_code)) return "Filtered by the carrier";
    return `Failed: ${(m.error_code && REASON_TEXT[m.error_code]) || REASON_TEXT.SEND_FAILED}`;
  }
  if (m.status === "blocked") return `Blocked: ${(m.error_code && REASON_TEXT[m.error_code]) || "the sending rules held it"}`;
  return WORDS[m.status] ?? null;
}

/** A scheduled message in the thread (Task R4a-2): "Scheduled for Tomorrow 9:00 AM, Chicago time" (and why the time moved), "Sending",
 *  "Failed: <why>", "Cancelled: <why>". A sent one shows as its message instead. */
export function scheduledWords(row: { send_at: string; status: string; error_code: string | null }, now: Date, timeZone: string): string {
  const why = (row.error_code && REASON_TEXT[row.error_code]) || null;
  if (row.status === "sending") return "Sending";
  if (row.status === "failed") return `Failed: ${why ?? REASON_TEXT.SEND_FAILED}`;
  if (row.status === "cancelled" && row.error_code === "TOO_LATE") return `Too late: ${why}`; // EN280
  if (row.status === "cancelled") return why ? `Cancelled: ${why}` : "Cancelled";
  return `Scheduled for ${laterWords(row.send_at, now, timeZone)}${why ? ` (moved: ${why})` : ""}`;
}
