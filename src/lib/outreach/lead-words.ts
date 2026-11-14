// Task R6a-7 (lead engine spec rev 8 "Screens", Screen decisions 9, 13 and 14; R6a-5's report: words for lead_gen and check_failed): what
// the prospecting screens say. No vendor or tool name anywhere here (Screen decision 14): the map data is "Open map data", with its
// licence's credit where it shows. Pure: the pages and their tests read it.
import type { Gate } from "./coverage";
import type { DidntMakeItReason } from "./pipeline";
import type { RunStatus, SkipReason } from "./types";

export const DIDNT_WORDS: Record<DidntMakeItReason, string> = {
  closed: "Closed",
  chain: "Chain or national brand",
  national_brand: "Chain or national brand",
  opted_out: "Asked not to be contacted before",
  blocked: "On the do-not-contact list",
  client: "Already a contact or a client",
  in_crm: "Already a contact or a client",
  restricted_word: "Its name or site has a word prospecting email never uses",
  no_site: "No website of its own",
  dead_site: "Its site is dead or parked",
  lead_gen: "Looks like a lead-generation or directory site",
  refused_reader: "Site refused our reader (kept for a phone call)",
  wrong_site: "Site didn't show the record's phone or licence number",
  no_phone: "No published phone number",
  no_address: "No email on their own site",
  notice: "Notice on the site against sharing addresses",
  no_mx: "Email domain has no mail server",
  below_tier: "Below the run's evidence bar",
  check_failed: "We could not check it, twice",
};
export const PERSON_SKIPS = "Skipped by a person";

/** Didn't make it as rows: reasons with the same words counted once, a person's skips beside them, largest first, none at 0. */
export function didntRows(counts: Partial<Record<string, number>>, byPerson = 0): { words: string; count: number }[] {
  const rows = new Map<string, number>();
  for (const [reason, words] of Object.entries(DIDNT_WORDS)) {
    const n = counts[reason] ?? 0;
    if (n > 0) rows.set(words, (rows.get(words) ?? 0) + n);
  }
  if (byPerson > 0) rows.set(PERSON_SKIPS, byPerson);
  return [...rows].map(([words, count]) => ({ words, count })).sort((a, b) => b.count - a.count);
}

export const SKIP_WORDS: Record<SkipReason, string> = {
  not_our_kind: "Not our kind of business",
  wrong_or_leadgen_site: "Wrong or lead-gen site",
  address_looks_wrong: "Address looks wrong",
  weak_finding: "Weak finding",
  already_talking: "Already talking to them",
  other: "Other",
};

// the lead's tier: the hook its first email leads with ("fits": none)
export const HOOK_WORDS: Record<string, string> = {
  only_phone: "Only a phone after hours",
  no_booking: "No online booking",
  site_weakness: "Site weakness",
  called: "Called: no answer",
  reviews: "Reviews seen",
  asked: "Asked us",
  fits: "Fits the run",
};
export const strengthWords = (strength: number, hook: string | null): string =>
  `Strength ${strength}${hook && hook !== "fits" && HOOK_WORDS[hook] ? ` · ${HOOK_WORDS[hook]}` : ""}`;

// Spec "Evidence tiers": the scale the drawer shows
export const STRENGTHS: readonly [number, string][] = [
  [1, "Fits"], [2, "Site weakness"], [3, "No online booking, or only a phone"], [4, "Called, or reviews seen"], [5, "Asked"],
];

export const RUN_STATUS_WORDS: Record<RunStatus, string> = { draft: "Draft", review: "Review", running: "Running", paused: "Paused", done: "Done" };

// The trades as New run offers them, and the run page's setup says them (fix round 1, EN462, R8)
export const TRADES: readonly [string, string][] = [["hvac", "HVAC"], ["plumbing", "Plumbing"], ["roofing", "Roofing"], ["electrical", "Electrical"], ["law", "Law firms"]];
const TRADE_LABELS = new Map(TRADES);
export const tradesWords = (trades: string[]): string => trades.map((t) => TRADE_LABELS.get(t) ?? t).join(", ") || "None";
/** A run that paused by itself, in words (a person's pause, "manual", says nothing more). R8: never its code. */
export const pausedWords = (reason: string | null): string | null =>
  reason && reason !== "manual" ? "This run paused by itself. An owner or admin can resume it." : null;

// private.outbound_start_problems' answers (lane 1's from R6c-3; the mailbox and its seed test from R6c-4: one code, mailbox, at the merge, C232)
export const START_PROBLEM_WORDS: Record<string, string> = {
  postal_address: "A postal address for the email footer. Add it in Settings, Sending.",
  sequence: "An email sequence that starts by hand, published, with the first email as its first step.",
  company_name: "An approved email's sending name has a word prospecting email never uses. Check Settings, Data sources.",
  mailbox: "An outreach mailbox that can be read and passed its newest seed test. Connect one and record a seed test in Settings, Sending.",
};

// R6c-4 (EN465 N1; the merge's C232): a Ready or approved lead whose address source is stopped (outreach_source_stops, not lifted) gets no
// first email until an owner or admin lifts the stop on Sending today. A lead with no recorded source reads as "unknown".
export const SOURCE_STOPPED_LINE = "Its address source is stopped";
/** Whether the lead's first email waits on its stopped address source: Ready or approved, and its source among the account's stopped ones. */
export const sourceStopped = (stopped: ReadonlySet<string>, addressSource: string | null, state: string): boolean =>
  (state === "ready" || state === "approved") && stopped.has(addressSource ?? "unknown");

/** Where a fact came from, in words, and the credit its licence asks for where the data shows (Screen decision 14). */
export function factSource(kind: string, attribution: string | null): { source: string; credit: string | null } {
  switch (kind) {
    case "overture": return { source: "Open map data", credit: attribution };
    case "osm": return { source: "Open map data", credit: "© OpenStreetMap contributors" };
    case "state_record": return { source: "State licence record", credit: null };
    case "site": return { source: "Their website", credit: null };
    case "audit": return { source: "Light site check", credit: null };
    case "person": return { source: "Checked by a person", credit: null };
    case "crm": return { source: "Your CRM", credit: null };
    case "upload": return { source: "A list you uploaded", credit: null };
    case "paid": return { source: "Paid contact data", credit: null };
    default: return { source: "Found by the finder", credit: null };
  }
}

/** The yield gate's notice (R6a-5's yield_gate), or null while free sources keep up. */
export function yieldWords(gate: Gate | string): string | null {
  if (gate === "low_yield") return "Free sources are running low for this run: fewer than 8 of every 100 businesses checked make it. Add areas or trades, or lower the evidence bar.";
  if (gate === "low_address") return "Free sources are running low for this run: fewer than 40 of every 100 qualified businesses publish an email address on their own site.";
  return null;
}

// Screen decision 9: the call-back watch is 48 clock hours from the test call, nights and weekends included
const WATCH_MS = 48 * 3_600_000;
export type Watch =
  | { state: "watching"; left: string; until: string }
  | { state: "waiting" } // 48 hours are over; the callback job writes the answer within minutes
  | { state: "none"; at: string } // no call came back
  | { state: "called_back"; at: string }
  | { state: "answered" }; // the test call was answered: nothing to watch

/** The watch of a test call (its lead's test_call fact) and its answer (the call_back fact the callback job writes), at `now`. */
export function callBackWatch(test: { placedAt: string; outcome: string }, back: { calledBack: boolean; at: string } | null, now: Date): Watch {
  if (test.outcome !== "no_answer" && test.outcome !== "left_voicemail") return { state: "answered" };
  if (back) return back.calledBack ? { state: "called_back", at: back.at } : { state: "none", at: back.at };
  const until = Date.parse(test.placedAt) + WATCH_MS;
  const left = until - now.getTime();
  if (left <= 0) return { state: "waiting" };
  const minutes = Math.floor(left / 60_000);
  return { state: "watching", left: `${Math.floor(minutes / 60)} h ${minutes % 60} min left`, until: new Date(until).toISOString() };
}

/**
 * Screen decision 4: what "Approve all shown" (and a card's Approve) may approve: the emails opened on the page, in the order they were
 * opened, of leads still listed, that passed both checks and are not approved yet. Never a closed email.
 */
// R6b-4 fix round 1 (EN467): never an email that quotes a site check over 30 days old (B4); at most 20 at once, the action's own limit (B15)
export const APPROVE_MAX = 20;
export function approvableShown<T extends { id: number; email1: { passed: boolean; approvedAt: string | null; stale?: boolean } | null }>(leads: T[], opened: number[]): T[] {
  return opened.flatMap((id) => {
    const lead = leads.find((l) => l.id === id);
    return lead?.email1 && lead.email1.passed && lead.email1.approvedAt === null && !lead.email1.stale ? [lead] : [];
  });
}
/** Merge gate (EN469, N2): Approve all shown takes the first 20 opened; each card's own Approve is never capped. */
export const approveAllOf = <T>(shown: T[]): T[] => shown.slice(0, APPROVE_MAX);

// R6c-3 fix round 2 (EN460 I3; Ruling EN461): a released lead whose run ended before its email went is "ended", its reason the run's code
// in lower case, else the run's status. Plain words, no vendor's name. Fix round 1 (EN462, review R4): the engine's stops (step.ts
// OUTREACH_STOPS) and R6c-4's held_too_long:<the hold's code> in words; any other code reads "its sequence stopped", never the code.
const ENDED: Record<string, string> = {
  outreach_blocked: "its address or its domain asked not to get prospecting email",
  gmail_bad_recipient: "the address does not exist",
  outreach_not_approved: "its email was not approved",
  outreach_no_lead: "its lead was not found",
  outreach_step_gone: "its sequence changed under it",
  completed: "its sequence finished before its first email went",
  exited: "its sequence was stopped before its first email went",
  failed: "its sending step failed",
  dnd: "it is on Do not disturb",
  opted_out: "it asked not to get more email",
  email_bounced: "an email to the address bounced",
};
// why a step waited (R6c-4's hold codes, as the gate answers them)
// every hold that can end a prospecting lead (held_too_long:<code>, R6c-4's C226): the outreach gate's and the engine's (the merge's C232)
const HELD: Record<string, string> = {
  ob011: "its mailbox was paused",
  ob015: "its mailbox was not connected or its mail could not be read", // EN472 W3
  ob052: "its mailbox was reading the mail it missed first", // R6d-1 fix round 2 (EN470 Z5)
  ob029: "it was written for another sender than its mailbox",
  ob049: "its address source was stopped",
  ob033: "a fact it quoted was out of date or no longer open", // Task R6d-2 fix round (EN479 M1); OB054 never ends a lead (outbound_held_end)
  outreach_stopped: "all prospecting email was stopped",
  waiting_for_send: "no one pressed Send",
  closed_day: "the account was closed those days",
  outreach_window: "the send window stayed closed for it",
  outreach_cap: "the day's sending limits were reached",
  outreach_duplicate: "the same email had already gone from its mailbox that day",
  transient: "sending kept failing for a while",
  connection_invalid: "its mailbox needed signing in again",
  gate_error: "a check before sending kept failing",
  zone_needed: "the business's time zone was not known",
};
export function endedWords(reason: string | null): string {
  if (reason?.startsWith("held_too_long")) {
    const why = HELD[reason.split(":")[1] ?? ""];
    return `Ended: it waited more than 5 business days to send${why ? `, because ${why}` : ""}`;
  }
  return `Ended: ${(reason && Object.hasOwn(ENDED, reason) && ENDED[reason]) || "its sequence stopped"}`;
}

/** A lead's first email that is not there (fix round 1, EN462, R1): still coming, could not be written (its model calls used), or at Ready. */
export const firstEmailWords = (state: string, failed: boolean): string =>
  state !== "ready" ? "Its first email is written once the lead is ready." : failed ? "We could not write this email." : "Its first email is being written.";

// Fix round 1 (EN462, review R2): what Erase removed and what stayed, and why (outbound_lead_erase's reasons)
const CONTACT_KEPT: Record<string, string> = {
  not_made: "it was there before this lead",
  message: "a message was sent to it or came from it, and send records are kept for the sending limits",
  deal: "it has a deal",
  appointment: "it has an appointment",
  workflow: "it is in another workflow",
  other_lead: "another lead uses it",
};
const COMPANY_KEPT: Record<string, string> = {
  not_made: "it was there before this lead",
  contact: "a contact still belongs to it",
  deal: "it has a deal",
  audit: "it has a full audit",
  other_lead: "another lead uses it",
  grant_workspace: "it has a grant workspace", // grants Task 1: outbound_finder_company_remove keeps a grant customer
};
const keptLine = (what: string, where: string, code: string, reasons: Record<string, string>) =>
  code === "removed" ? `Its ${what} was removed from ${where}.`
    : code === "not_asked" ? `Its ${what} stays in ${where}, as you chose.`
      : Object.hasOwn(reasons, code) ? `Its ${what} stays in ${where}: ${reasons[code]}.` : `Its ${what} stays in ${where}.`;
/** After Erase: the lines to show, from what the erasure answered ("removed" or why it stays; absent when the lead had none). */
export function erasedWords(result: { contact?: string; company?: string }): string[] {
  return [
    "The lead was erased.",
    ...(result.contact ? [keptLine("contact", "Contacts", result.contact, CONTACT_KEPT)] : []),
    ...(result.company ? [keptLine("company", "Companies", result.company, COMPANY_KEPT)] : []),
  ];
}

const AND = new Intl.ListFormat("en-US", { type: "conjunction" });
/** Which of the lead's numbered facts an email states (fix round 1, EN462, R8): "fact 2", "facts 2 and 3"; null for none. */
export const statedWords = (numbers: number[]): string | null =>
  numbers.length === 0 ? null : `It states ${numbers.length === 1 ? "fact" : "facts"} ${AND.format(numbers.map(String))} of this lead.`;

// Task R6d-1 fix round 1 (Ruling EN468 Q6): why an address, domain or number is blocked, by its block's source (private.outreach_blocks.source),
// for any page that says so; the reply sources R6d-1 added included
export const BLOCK_SOURCE_WORDS: Record<string, string> = {
  unsubscribe: "Used the stop link in a prospecting email",
  stop_reply: "Replied asking us to stop",
  complaint: "Called our email spam or abuse",
  manual: "Added to Do not contact by a person",
  erasure: "Erased on request",
  do_not_call: "Asked not to be called",
  bounce: "The address does not exist (its email bounced)",
  not_interested: "Replied not interested",
};

/**
 * EN472 W3: why a stop the stop words read has no lift (outreach_stop_blocks' kept_by): another block of the address (its source), the
 * email's own stop link used ("link"), or another reply of the address ("reply").
 */
export function stopKeptWords(reason: string): string {
  const why = reason === "reply" ? "Another reply from it asked to stop, called our email spam or said not interested"
    : BLOCK_SOURCE_WORDS[reason === "link" ? "unsubscribe" : reason];
  return `No lift: this address is blocked for another reason too.${why ? ` ${why}.` : ""}`;
}
