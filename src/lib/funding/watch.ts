// The 120-day watch (funding F-2 spec §8, F2-E) in words: Funding HQ's "Closed files we are watching", its needs-you card, the deal's
// dialog and the lost headline's line. Pure: client components import it. Dates are calendar days ("YYYY-MM-DD", the client's own). The
// watch's rules live in SQL (supabase/migrations/20261117230000_funding_f2_e_watch.sql); this only says them.
import { dayWords, plural } from "@/lib/format";
import type { AttentionItem } from "@/lib/hq/attention";

/** A row of public.funding_watches_list (the generated types mark every column non-null; these may be null). */
export type WatchRow = {
  watch_id: number;
  opportunity_id: number;
  business: string;
  lenders: { id: number; name: string }[]; // sent the file and did not decline, in the order they got it
  starts_on: string;
  ends_on: string;
  mid_on: string; // the midway check, 60 days in
  mid_done_on: string | null;
  outcome: "none" | "funded_elsewhere" | null; // null: still open
  outcome_lender: string | null;
  outcome_on: string | null;
  fee_id: number | null;
};

// The words (§8.4). The claims test reads every entry.
export const WATCH_WORDS = {
  title: "Closed files we are watching",
  lead: "For 120 days after a file closes, the client agreed not to take funding from the lenders we sent it to. Check with them midway and at the end.",
  empty: "No closed file is being watched.",
  caption: "Closed files we are watching, soonest end first",
  record: "Record what you found",
  dialog: "What did you find?",
  funded: "They funded with one of these lenders",
  nothing: "Nothing found",
  lender: "Which lender",
  fundedOn: "Funded on",
  fundedOnHint: "The day the lender paid the client, from the lender or the client.",
  amount: "Amount funded",
  amountHint: "What the lender paid out. The fee line is the fee agreement's share of it, and goes to Fees owed.",
  nothingHint: (ends: string) => `Before ${ends} this records the midway check and the watch stays open. From ${ends} on, it ends the watch.`,
  afterEnd: (ends: string) => `If you learn the client funded with one of these lenders by ${ends}, record it here. The fee is still owed.`, // EN921 (M5)
  nothingHintDone: (ends: string) => `The midway check is saved. From ${ends} on, Nothing found ends the watch.`, // EN921 (M3)
  noMoney: "Only people with money access record a fee. Ask an owner or admin.",
  pick: "Choose what you found.",
  save: "Save",
  done: "Done",
  card: "Watch",
  cardAction: "See the watch",
  savedFee: (business: string, lender: string) => `Saved: ${business} funded with ${lender}. The fee line is in Fees owed.`,
  savedMidway: (ends: string) => `Saved: nothing found at the midway check. The watch stays open until ${ends}.`,
  savedEnded: "Saved: the watch ended with nothing found.",
  savedAlready: "Already saved: nothing found at the midway check.", // EN921 (M3): pressed again before the last day
  fundedPhase: (lender: string, day: string) => `Funded with ${lender} on ${day} (120-day watch)`, // EN921 (M2)
};

/** "Harbor", "Harbor and Bayview", "Harbor, Bayview or Cedar" (the twin of private.funding_watch_either). */
export const either = (names: string[], word: "and" | "or") => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`);
const names = (w: WatchRow) => w.lenders.map((l) => l.name);
// the midway check is next until it is recorded or the last day comes
const midwayNext = (w: WatchRow, today: string) => w.mid_done_on === null && today < w.ends_on;

/** The headline's line for the deal's watch: open, ended with nothing found, or funded elsewhere. */
export function watchLine(w: WatchRow): string {
  if (w.outcome === "funded_elsewhere") return `Funded with ${w.outcome_lender ?? "a watched lender"} on ${dayWords(w.outcome_on!)}: fee line made.`;
  if (w.outcome === "none") return `Watch ended ${dayWords(w.outcome_on!)}: nothing found.`;
  return `Watching until ${dayWords(w.ends_on)}${w.lenders.length > 0 ? ` for funding from ${either(names(w), "or")}` : ""}.`;
}

/** EN921 (M2): the Funded phase's words once the watch made the fee line; null otherwise. */
export const fundedWith = (w: WatchRow): string | null =>
  w.outcome === "funded_elsewhere" ? WATCH_WORDS.fundedPhase(w.outcome_lender ?? "a watched lender", dayWords(w.outcome_on!)) : null;

/** EN921 (M3): what "Nothing found" does now: before the midway check is saved, it saves it; after, it only ends the watch from the last day. */
export const nothingHint = (w: WatchRow): string => (w.mid_done_on === null ? WATCH_WORDS.nothingHint : WATCH_WORDS.nothingHintDone)(dayWords(w.ends_on));

/** EN923 (N3): the watch can still take a fee: a lender is left to name, and it is open or ended with nothing found (EN921, M5). */
export const takesFee = (w: WatchRow): boolean => w.lenders.length > 0 && (w.outcome === null || w.outcome === "none");

/** EN923 (N3): Record what you found is offered: on an open watch (Nothing found is always there), and on one ended with nothing found only
 * when the person may record the fee and a lender is left to name, so the dialog never dead-ends. */
export const recordable = (w: WatchRow, money: boolean): boolean => w.outcome === null || (w.outcome === "none" && money && takesFee(w));

/** EN921 (M4): the latest funded day the watch takes: today, or its last day once that has passed. */
export const fundedMax = (w: WatchRow, today: string): string => (today < w.ends_on ? today : w.ends_on);

/** "Midway check due Jan 29, 2027", then the last check; "was due" once its day has passed. */
export function watchCheck(w: WatchRow, today: string): string {
  const [what, day] = midwayNext(w, today) ? ["Midway check", w.mid_on] : ["Last check", w.ends_on];
  return `${what} ${day < today ? "was due" : "due"} ${dayWords(day)}`;
}

/** A check is due from its day on, until it is recorded. */
export const checkDue = (w: WatchRow, today: string) => w.outcome === null && (midwayNext(w, today) ? today >= w.mid_on : today >= w.ends_on);

/** What to ask the lenders at the watch's next check, as its task says it. */
export const askLine = (w: WatchRow, today: string) =>
  midwayNext(w, today) ? `Ask ${either(names(w), "and")} whether ${w.business} funded with them.` : `Last check for ${w.business}: did it fund with ${either(names(w), "or")}?`;

/** HQ's rows: the open watches (the read's order, soonest end first), each with its deal, lenders, end and next check. */
export function watchRows(clientId: number, watches: WatchRow[], today: string) {
  return watches
    .filter((w) => w.outcome === null)
    .map((w) => ({
      key: w.watch_id,
      watch: w,
      business: w.business,
      href: `/clients/${clientId}/opportunities/${w.opportunity_id}`,
      sent: w.lenders.length > 0 ? `Sent to ${names(w).join(", ")} · watching until ${dayWords(w.ends_on)}` : `Watching until ${dayWords(w.ends_on)}`,
      check: watchCheck(w, today),
      due: checkDue(w, today),
    }));
}

/** The needs-you card: "Watch: 1 check due", with what to ask at the first one. */
export function watchCard(watches: WatchRow[], today: string): AttentionItem | null {
  const due = watches.filter((w) => checkDue(w, today));
  if (due.length === 0) return null;
  return {
    key: "watches",
    kind: "overdue_work",
    tone: "info",
    who: WATCH_WORDS.card,
    title: `${plural(due.length, "check")} due`,
    sentence: askLine(due[0]!, today),
    action: { label: WATCH_WORDS.cardAction, href: "#watches" },
  };
}

/** The read's rows as WatchRow (its lenders are jsonb). */
export const watchRowsOf = (rows: (Omit<WatchRow, "lenders" | "outcome"> & { lenders: unknown; outcome: string | null })[]): WatchRow[] =>
  rows.map((r) => ({ ...r, outcome: r.outcome as WatchRow["outcome"], lenders: Array.isArray(r.lenders) ? (r.lenders as WatchRow["lenders"]) : [] }));
