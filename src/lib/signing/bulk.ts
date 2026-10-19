import { finalText, reasonText } from "@/lib/automation/describe";
import { type EmailState, signingState } from "./state";

// A bulk send's progress in words (Task 87, EN175). Pure: the progress page reads the items with the member's session and each made item's
// email outcome in SQL (signing_email_states), then groups them here: sent, waiting for the send window, waiting to go, not sent, skipped.

export type BulkItem = {
  id: number;
  contact_id: number | null;
  contact: string;
  status: "queued" | "made" | "skipped" | "failed";
  reason: string | null;
  not_before: string;
  request_id: number | null;
  request_status: string | null;
  email: EmailState | null;
};
export type BulkGroup = "sent" | "window" | "queued" | "failed" | "skipped";
export const BULK_GROUPS: { group: BulkGroup; words: string }[] = [
  { group: "sent", words: "Sent" },
  { group: "window", words: "Waiting for the send window" },
  { group: "queued", words: "Waiting to go" },
  { group: "failed", words: "Not sent" },
  { group: "skipped", words: "Skipped" },
];

// the gate's holds that wait for a time of day or a day (the rest are tried again within the hour)
const WINDOW = new Set(["SEND_WINDOW", "CLOSED_DAY", "QUIET_HOURS"]);
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// `words`: finalText once the contact is not tried again (failed, skipped, blocked), so it never reads "so it tries again" (C142 a)
const why = (code: string | null, words = reasonText) => (code === "SEND_WINDOW" ? "Outside this send's hours" : code ? sentence(words(code)) : null);
const WINDOW_WORDS = "Waiting for the send window";

/** One contact's status: its group, the words, why (a reason's words) and, while it waits for its time, when it may go. */
export function bulkItemState(item: BulkItem, now: number): { group: BulkGroup; words: string; why: string | null; at: string | null } {
  if (item.status === "skipped") return { group: "skipped", words: "Skipped", why: why(item.reason, finalText), at: null };
  if (item.status === "failed") return { group: "failed", words: "Not sent", why: why(item.reason, finalText), at: null };
  if (item.status === "queued") {
    return Date.parse(item.not_before) > now
      ? { group: "window", words: WINDOW_WORDS, why: why(item.reason), at: item.not_before }
      : { group: "queued", words: "Waiting to go", why: null, at: null };
  }
  const email = item.email;
  if (email?.emailed) return { group: "sent", words: signingState(item.request_status ?? "sent", email).words, why: null, at: null };
  if (email?.last_kind === "email_unknown") return { group: "failed", words: "Not known whether it went", why: "Open it and use Send again if they did not get it", at: null };
  if (email?.last_kind === "email_blocked") {
    if (email.last_decision === "block") return { group: "failed", words: "Not sent", why: why(email.last_code, finalText), at: null };
    if (email.last_code && WINDOW.has(email.last_code)) return { group: "window", words: WINDOW_WORDS, why: why(email.last_code), at: null };
    return { group: "queued", words: "Waiting to go", why: email.last_code ? `${why(email.last_code)}. It is tried again within the hour.` : null, at: null };
  }
  return { group: "queued", words: "Sending", why: null, at: null };
}

/** How many items are in each group. */
export function bulkCounts(items: BulkItem[], now: number): Record<BulkGroup, number> {
  const counts: Record<BulkGroup, number> = { sent: 0, window: 0, queued: 0, failed: 0, skipped: 0 };
  for (const item of items) counts[bulkItemState(item, now).group] += 1;
  return counts;
}
