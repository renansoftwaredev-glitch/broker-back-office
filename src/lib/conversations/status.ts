import { REASON_TEXT } from "@/lib/automation/describe";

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
