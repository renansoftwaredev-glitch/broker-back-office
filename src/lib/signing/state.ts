import { finalText, reasonText } from "@/lib/automation/describe";

// A signing request's status in words for staff (engine Task 84b). Pure: the lists and the request page read the email outcome in SQL
// (signing_email_states, fix round 1 I2), so a request with many events still reads right.

/** The signer's email outcome since its latest link: whether an email went, and the latest email event, its code and the gate's decision. */
export type EmailState = { emailed: boolean; last_kind: string | null; last_code: string | null; last_decision: string | null; held_positions?: number[] };

export type SigningRow = {
  id: number;
  title: string;
  status: string;
  sent_at: string;
  signed_at: string | null;
  contact_id: number | null;
  contact: string;
  email: EmailState | null;
  // how many of its signers have signed, of how many (Task 85a: "Signed 1 of 2" between turns)
  signers: { signed: number; total: number };
};

const STATUS_WORDS: Record<string, string> = {
  sent: "Sent",
  viewed: "Opened",
  signed: "Signed",
  paper_requested: "Asked for paper",
  expired: "Expired",
  declined: "Declined",
  voided: "Voided",
};

/** A signer's status in words on the request page (Task 85a): "Waiting" for their turn, "Signed", "Declined"; "Stopped" when another stopped it. */
export const SIGNER_WORDS: Record<string, string> = {
  waiting: "Waiting",
  sent: "Link sent",
  viewed: "Opened",
  consented: "Opened",
  signed: "Signed",
  declined: "Declined",
  voided: "Stopped",
  paper_requested: "Asked for paper",
  expired: "Expired",
};

/**
 * The request's status in words, and whether its latest link still waits for its email (a hold, a block or an unknown outcome since the
 * latest send, M2 and the Task 84a re-review N2): then Send again is offered. A blocked email is not tried again, and says so. A request
 * part signed reads "Signed 1 of 2" (Task 85a); its email state is the signer's whose turn it is.
 */
export function signingState(status: string, email: EmailState | null, signers?: { signed: number; total: number }): { words: string; waiting: boolean } {
  const progress = status === "partly_signed" ? `Signed ${signers?.signed ?? 1} of ${signers?.total ?? 2}` : null;
  const open = progress ?? STATUS_WORDS[status];
  if (!["sent", "viewed", "partly_signed"].includes(status)) return { words: open ?? status, waiting: false };
  const lead = progress ? `${progress}. ` : "";
  if (email?.emailed) return { words: open!, waiting: false };
  if (email?.last_kind === "email_unknown") return { words: `${lead}Not known whether the email went`, waiting: true };
  if (email?.last_kind !== "email_blocked" || !email.last_code) return { words: `${lead}Not sent yet`, waiting: true };
  const block = email.last_decision === "block";
  const why = `${lead}Not sent yet: ${(block ? finalText : reasonText)(email.last_code)}`;
  return { words: block ? `${why}. It is not tried again until you send it again.` : why, waiting: true };
}

/** "Every 3 days, 1 of 3 sent": the reminders that went (the `reminded` events), never the slots the sweep claimed (fix round 1, I1). */
export const remindersWords = (every: number, sent: number) => (every === 0 ? "Off" : `Every ${every} ${every === 1 ? "day" : "days"}, ${sent} of 3 sent`);

export const SIGNING_FILTERS = [
  ["", "All"],
  ["waiting", "Waiting for a signature"],
  ["signed", "Signed"],
  ["paper_requested", "Asked for paper"],
  ["declined", "Declined"],
  ["voided", "Voided"],
  ["expired", "Expired"],
] as const;
/** The request statuses a filter value reads (an unknown value reads all). */
export const filterStatuses = (filter: string): string[] | null =>
  filter === "waiting" ? ["sent", "viewed", "partly_signed"] : ["signed", "paper_requested", "declined", "voided", "expired"].includes(filter) ? [filter] : null;

/**
 * A hand-off in the history (Task 87): the signer handed their place on, or the sender replaced them, with why (the handed_off event's
 * detail, written by the database).
 */
export function handoffWords(detail: unknown): string {
  const d = (typeof detail === "object" && detail !== null ? detail : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof d[key] === "string" ? (d[key] as string) : "");
  if (!text("to_name")) return "Handed to someone else";
  const to = `${text("to_name")} (${text("to_email")})`;
  return d.by === "sender"
    ? `${text("by_name")} replaced ${text("from_name") || text("from_email")} with ${to}: ${text("reason")}`
    : `${text("by_name")} handed it to ${to}: ${text("reason")}`;
}

const AND = new Intl.ListFormat("en", { type: "conjunction" });
export type CopyRequest = { title: string; original_document_id: number; signed_document_id: number | null; signing_signers: { name: string | null; signed_name: string | null }[] };

/**
 * F2-J (ruling EN941, 7): a signing's two copies by its title and signers, for the documents lists (the file name keeps its fixed shape,
 * contract-N.pdf): "Business funding application, signed by Dana Whitfield"; the copy sent, "…, as sent to Dana Whitfield". By document id.
 */
export function copyTitles(requests: readonly CopyRequest[]): Map<number, string> {
  const names = (list: (string | null)[]) => AND.format(list.filter((n): n is string => !!n?.trim()));
  const titles = new Map<number, string>();
  for (const r of requests) {
    const to = names(r.signing_signers.map((s) => s.name));
    titles.set(r.original_document_id, to ? `${r.title}, as sent to ${to}` : `${r.title}, as sent`);
    if (r.signed_document_id === null) continue;
    const by = names(r.signing_signers.map((s) => s.signed_name ?? s.name));
    titles.set(r.signed_document_id, by ? `${r.title}, signed by ${by}` : `${r.title}, signed`);
  }
  return titles;
}

/** Task ES-2b (item 4): a signer on a Documents card: their name or address, role, place, group and status. */
export type CardSigner = { position: number; signing_group: number; role: string | null; name: string | null; email: string | null; status: string; expires_at: string | null };

const AND_LIST = new Intl.ListFormat("en", { type: "conjunction" });
const who = (s: CardSigner) => s.name?.trim() || s.email || `signer ${s.position}`;

/**
 * Task ES-2b (item 4): what happens next with a request, in plain words, for its Documents card: who it waits for (every signer of the group
 * whose turn it is), or what staff can do now. `waiting`: its latest email has not gone (signingState). Fix round 1 (correctness 5): who signs
 * after them by name, and the held-email line names only the signers of the turn in `held` (signing_email_states' held_positions; the whole
 * turn when none is named).
 */
export function nextStep(status: string, signers: readonly CardSigner[], waiting: boolean, held: readonly number[] = []): string {
  const unsigned = signers.filter((s) => s.status !== "signed");
  const group = (n: number) => unsigned.filter((s) => s.signing_group === n).sort((a, b) => a.position - b.position);
  const turn = Math.min(...unsigned.map((s) => s.signing_group));
  const current = group(turn);
  const names = AND_LIST.format(current.map(who));
  if (["sent", "viewed", "partly_signed"].includes(status)) {
    const notGone = current.filter((s) => held.includes(s.position));
    if (waiting) return `The email to ${AND_LIST.format((notGone.length > 0 ? notGone : current).map(who))} has not gone. Send it again from here or from the document.`;
    const next = group(Math.min(...unsigned.filter((s) => s.signing_group > turn).map((s) => s.signing_group)));
    const then = next.length === 0 ? "" : ` Then ${AND_LIST.format(next.map(who))} ${next.length === 1 ? "signs" : "sign"}.`;
    return `Waiting for ${names} to sign${current.length > 1 ? ", at the same time" : ""}.${then}`;
  }
  if (status === "expired") return `The link to ${names} expired. Open the document to send it again or give it a new deadline.`;
  if (status === "signed") return "Everyone signed. The signed copy is on the document's page.";
  if (status === "declined") return `${AND_LIST.format(signers.filter((s) => s.status === "declined").map(who)) || "A signer"} declined. Nothing more happens unless you send a new one.`;
  if (status === "paper_requested") return `${AND_LIST.format(signers.filter((s) => s.status === "paper_requested").map(who)) || "A signer"} asked for paper. Send it to them on paper.`;
  if (status === "voided") return "Voided. Nothing more happens.";
  return "";
}

/** The deadline a card shows: when the links of the group whose turn it is stop working (the earliest), or null when none is open. */
export function cardDeadline(signers: readonly CardSigner[]): string | null {
  const open = signers.filter((s) => ["sent", "viewed", "consented", "expired"].includes(s.status) && s.expires_at).map((s) => s.expires_at!);
  return open.length > 0 ? open.sort()[0]! : null;
}

/** Task ES-2b (item 4): the Documents page's filters as the address carries them, each checked (anything else reads as no filter). */
export type CardFilters = { status: string; statuses: string[] | null; signer: string; from: string; to: string; template: "" | "none" | number };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function cardFilters(query: Record<string, string | string[] | undefined>): CardFilters {
  const one = (key: string) => (typeof query[key] === "string" ? (query[key] as string).trim() : "");
  const statuses = filterStatuses(one("status"));
  const template = one("template");
  return {
    status: statuses ? one("status") : "",
    statuses,
    signer: Array.from(one("signer")).slice(0, 100).join(""),
    from: DAY.test(one("from")) ? one("from") : "",
    to: DAY.test(one("to")) ? one("to") : "",
    template: template === "none" ? "none" : /^[1-9][0-9]{0,17}$/.test(template) ? Number(template) : "",
  };
}
