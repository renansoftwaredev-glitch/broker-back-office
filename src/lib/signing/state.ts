import { reasonText } from "@/lib/automation/describe";

// A signing request's status in words for staff (engine Task 84b). Pure: the lists and the request page read the email outcome in SQL
// (signing_email_states, fix round 1 I2), so a request with many events still reads right.

/** The signer's email outcome since its latest link: whether an email went, and the latest email event, its code and the gate's decision. */
export type EmailState = { emailed: boolean; last_kind: string | null; last_code: string | null; last_decision: string | null };

export type SigningRow = {
  id: number;
  title: string;
  status: string;
  sent_at: string;
  signed_at: string | null;
  contact_id: number | null;
  contact: string;
  email: EmailState | null;
};

const STATUS_WORDS: Record<string, string> = { sent: "Sent", viewed: "Opened", signed: "Signed", paper_requested: "Asked for paper", expired: "Expired" };

/**
 * The request's status in words, and whether its latest link still waits for its email (a hold, a block or an unknown outcome since the
 * latest send, M2 and the Task 84a re-review N2): then Send again is offered. A blocked email is not tried again, and says so.
 */
export function signingState(status: string, email: EmailState | null): { words: string; waiting: boolean } {
  if (status !== "sent" && status !== "viewed") return { words: STATUS_WORDS[status] ?? status, waiting: false };
  if (email?.emailed) return { words: STATUS_WORDS[status]!, waiting: false };
  if (email?.last_kind === "email_unknown") return { words: "Not known whether the email went", waiting: true };
  if (email?.last_kind !== "email_blocked" || !email.last_code) return { words: "Not sent yet", waiting: true };
  const why = `Not sent yet: ${reasonText(email.last_code)}`;
  return { words: email.last_decision === "block" ? `${why}. It is not tried again until you send it again.` : why, waiting: true };
}

/** "Every 3 days, 1 of 3 sent": the reminders that went (the `reminded` events), never the slots the sweep claimed (fix round 1, I1). */
export const remindersWords = (every: number, sent: number) => (every === 0 ? "Off" : `Every ${every} ${every === 1 ? "day" : "days"}, ${sent} of 3 sent`);

export const SIGNING_FILTERS = [
  ["", "All"],
  ["waiting", "Waiting for a signature"],
  ["signed", "Signed"],
  ["paper_requested", "Asked for paper"],
  ["expired", "Expired"],
] as const;
/** The request statuses a filter value reads (an unknown value reads all). */
export const filterStatuses = (filter: string): string[] | null =>
  filter === "waiting" ? ["sent", "viewed"] : ["signed", "paper_requested", "expired"].includes(filter) ? [filter] : null;
