// Funding HQ in words (Funding Task 28, spec §9.3; FB §7): stuck files, the tiles, the lender scorecard and upkeep, from the rows of
// public.funding_files() and public.funding_lender_stats(). The page and the Agency HQ loader import it. Task F1-2c adds the reads of the
// route, the money and the scorecard (funding spec §17.2), which take the caller's client as fundingFiles does, so nothing here imports a
// server module; the rest is pure.
//  * Every clock reads a stored time (carry 1). "N days" counts calendar days from the client's today, and a stored time is first put
//    on the client's calendar (carry 2): each row carries its client's time_zone and today.
//  * The scorecard shows components only, never a combined score; a rate reads "3 of 5 (60%)", or "no submissions" (carry 7).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { formatDateTime, plural } from "@/lib/format";
import type { AttentionItem } from "@/lib/hq/attention";
import { usd } from "@/lib/proposals/figure";
import { addDays, daysBetween, localDate } from "@/lib/time";
import { FOOTER_MISSING } from "./footer";
import { dayWords, lenderStatusWords } from "./lenders";
import type { LenderStatus } from "./match";
import { declineWords } from "./offers";
import type { Phase } from "./phases";
import { DOCS_COMPLETE_DAYS, OFFER_EXPIRING_DAYS, STUCK_STAGE_DAYS, UPKEEP_CONTACT_DAYS, UPKEEP_DUE_DAYS } from "./thresholds";

// One row of funding_files(): a deal in the business_funding or personal_funding pipeline. Dates are "YYYY-MM-DD" in the client's zone,
// times ISO instants.
export type FundingFile = {
  client_id: number;
  opportunity_id: number;
  name: string;
  pipeline_key: string;
  stage_name: string;
  stage_kind: string; // open, won or lost
  created_on: string | null;
  closed_on: string | null;
  entered_stage_at: string | null; // the newest stage change, else when the deal was made
  today: string;
  follow_up_due_at: string | null; // the earliest follow-up of a submission still waiting for the lender's decision
  decided: boolean; // every submission sent (and not withdrawn) has the lender's decision
  link_created_at: string | null; // the deal's newest link that asks for documents
  docs_requested: number;
  docs_received: number;
  docs_complete_at: string | null; // the last document's receipt, once all of them are in
  overdue_stips: number;
  offer_expires_on: string | null; // the earliest open offer the client has not answered, not yet expired
  offer_chosen: boolean;
  funded_cents: number | null;
  funded_on: string | null;
  time_zone: string;
};

// One row of funding_lender_stats(): counts over the submissions sent in the period, and the lender's upkeep facts.
export type LenderStat = {
  lender_id: number;
  name: string;
  status: LenderStatus;
  has_active_agreement: boolean;
  submitted: number; // sent in the period, withdrawn ones not counted
  approved: number; // at offer, accepted or funded
  offers: number; // with an offer on file
  funded: number;
  withdrawn: number;
  median_days_to_decision: number | null;
  median_days_to_funding: number | null;
  stips_per_deal: number | null;
  decline_codes: Record<string, number>;
  last_contact_on: string | null;
  next_review_on: string | null;
  volume_minimum_cents: number | null;
  funded_30d_cents: number;
  // Read under the money rule, so 0 means "none" or "cannot see": never shown to users. It only decides whether an offboarded lender
  // keeps its scorecard row (review m5).
  open_commissions: number;
};

// funding_money_stats books each fee's amount paid on its last payment date: deal_fees keeps one cumulative paid_cents and one paid_on,
// not each payment, so the tile says so (review m7).
export const FEES_COLLECTED_LABEL = "Fees collected (by last payment date)";
// F2-A (spec §5.2 (g)): paid_cents now holds the late fees paid too
export const FEES_COLLECTED_MEANING = "Our fees and late fees paid, each counted on the day of its last payment.";

export type StuckReason = "stage" | "no_decision" | "documents" | "stip" | "offer_expiring";

// A stored time as the client's calendar day.
const dayOf = (iso: string, timeZone: string) => localDate(new Date(iso), timeZone);

// Why an open file is stuck, in words, in a fixed order; [] when it is not (or when the deal is closed).
export function stuckReasons(f: FundingFile, now: Date): { reason: StuckReason; text: string }[] {
  if (f.stage_kind !== "open") return [];
  const out: { reason: StuckReason; text: string }[] = [];
  if (f.entered_stage_at !== null) {
    const days = daysBetween(dayOf(f.entered_stage_at, f.time_zone), f.today);
    if (days > STUCK_STAGE_DAYS) out.push({ reason: "stage", text: `${days} days in ${f.stage_name}` });
  }
  if (!f.decided && f.follow_up_due_at !== null && now.getTime() > Date.parse(f.follow_up_due_at)) {
    out.push({ reason: "no_decision", text: `No lender decision since ${dayWords(dayOf(f.follow_up_due_at, f.time_zone))}` });
  }
  if (f.link_created_at !== null && f.docs_requested > 0 && f.docs_complete_at === null) {
    const days = daysBetween(dayOf(f.link_created_at, f.time_zone), f.today);
    if (days > DOCS_COMPLETE_DAYS) {
      out.push({ reason: "documents", text: `Documents incomplete ${days} days after the link: ${f.docs_received} of ${f.docs_requested} received` });
    }
  }
  if (f.overdue_stips > 0) out.push({ reason: "stip", text: `${plural(f.overdue_stips, "lender condition")} overdue` });
  if (!f.offer_chosen && f.offer_expires_on !== null) {
    const days = daysBetween(f.today, f.offer_expires_on);
    if (days >= 0 && days <= OFFER_EXPIRING_DAYS) {
      out.push({ reason: "offer_expiring", text: `An offer expires ${dayWords(f.offer_expires_on)} and the client has not chosen` });
    }
  }
  return out;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

// The tiles anyone on the client may see (the money tiles come from funding_money_stats). `today` is the client's date.
//  * Funded: won deals by their funding date, this month and this year; the median counts the days from the deal's creation (the
//    application) to its funding date over this year's.
//  * Complete documents within 7 days (FB §7): of the deals whose link was made this month, those whose requested documents were all
//    received by day 7 after the link (the link's day is day 0). A link still inside its 7 days with documents missing counts on neither
//    side, so the tile does not read low early in the month (review m6).
export function fundingTiles(files: FundingFile[], today: string) {
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const funded = files.filter((f) => f.stage_kind === "won" && f.funded_on !== null && f.funded_cents !== null && f.funded_on.startsWith(year));
  const linked = files.flatMap((f) => {
    if (f.link_created_at === null) return [];
    const linkDay = dayOf(f.link_created_at, f.time_zone);
    if (!linkDay.startsWith(month)) return [];
    const doneIn = f.docs_complete_at === null ? null : daysBetween(linkDay, dayOf(f.docs_complete_at, f.time_zone));
    return doneIn !== null || daysBetween(linkDay, today) > DOCS_COMPLETE_DAYS ? [doneIn] : [];
  });
  const sum = (list: FundingFile[]) => list.reduce((total, f) => total + f.funded_cents!, 0);
  return {
    fundedMonthCents: sum(funded.filter((f) => f.funded_on!.startsWith(month))),
    fundedYearCents: sum(funded),
    completeDocs7d: { complete: linked.filter((d) => d !== null && d <= DOCS_COMPLETE_DAYS).length, total: linked.length },
    medianDaysToFund: median(funded.flatMap((f) => (f.created_on === null ? [] : [daysBetween(f.created_on, f.funded_on!)]))),
  };
}

const NO_SUBMISSIONS = "no submissions";
const rate = (n: number, of: number) => (of === 0 ? NO_SUBMISSIONS : `${n} of ${of} (${Math.round((100 * n) / of)}%)`);
const medianDays = (d: number | null, none: string) => (d === null ? none : `${+d.toFixed(1)} day${d === 1 ? "" : "s"}`);

// The lender table, one row per lender in words (spec §9.3; DL §9.8). A prospect or applying lender shows only with submissions in the
// period; an offboarded one keeps its row while it has submissions in the period or a commission is open (carry 5; spec §5.1 "still
// tracks open commissions").
export function scorecardRows(stats: LenderStat[]) {
  return stats
    .filter(
      (s) =>
        s.submitted + s.withdrawn > 0 || s.status === "active" || s.status === "paused" || (s.status === "offboarded" && s.open_commissions > 0),
    )
    .map((s) => ({
      lenderId: s.lender_id,
      name: s.name,
      status: lenderStatusWords(s.status, s.has_active_agreement),
      quiet: s.submitted + s.withdrawn === 0, // nothing sent in the period: the row says so once (Task 98-3a)
      submitted: String(s.submitted),
      approvalRate: rate(s.approved, s.submitted),
      offerRate: rate(s.offers, s.submitted),
      fundedRate: rate(s.funded, s.submitted),
      withdrawn: String(s.withdrawn),
      daysToDecision: medianDays(s.median_days_to_decision, "no decisions yet"),
      daysToFunding: medianDays(s.median_days_to_funding, "none funded yet"),
      stipsPerDeal: s.submitted === 0 || s.stips_per_deal === null ? NO_SUBMISSIONS : String(+s.stips_per_deal.toFixed(1)),
      declineReasons:
        Object.entries(s.decline_codes)
          .map(([code, n]) => [declineWords(code) ?? "Not stated", n] as const)
          .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
          .map(([words, n]) => `${words} ${n}`)
          .join(", ") || "none",
    }));
}

// Upkeep alerts (spec §9.3; DL §6.3, §9.2) for active lenders, then the broker's insurance (lender null). `today` is the client's date.
//  * Last contact more than UPKEEP_CONTACT_DAYS ago, or none on record.
//  * A review date within UPKEEP_DUE_DAYS, or past.
//  * Funded in the trailing 30 days below an active agreement's volume minimum.
//  * Insurance is in date only while it expires after today (Task 19 M8); it alerts once it expires within UPKEEP_DUE_DAYS.
export function upkeepAlerts(stats: LenderStat[], profile: { insurance_expires_on: string | null }, today: string) {
  const out: { lender: string | null; lenderId: number | null; text: string }[] = [];
  for (const s of stats) {
    if (s.status !== "active") continue;
    const alert = (text: string) => out.push({ lender: s.name, lenderId: s.lender_id, text });
    if (s.last_contact_on === null) alert(`No contact with ${s.name} on record`);
    else {
      const since = daysBetween(s.last_contact_on, today);
      if (since > UPKEEP_CONTACT_DAYS) alert(`Last contact with ${s.name} was ${since} days ago, on ${dayWords(s.last_contact_on)}`);
    }
    if (s.next_review_on !== null && daysBetween(today, s.next_review_on) <= UPKEEP_DUE_DAYS) {
      alert(`Review of ${s.name} ${s.next_review_on < today ? "was" : "is"} due ${dayWords(s.next_review_on)}`);
    }
    if (s.volume_minimum_cents !== null && s.funded_30d_cents < s.volume_minimum_cents) {
      alert(
        `${usd(s.funded_30d_cents)} funded with ${s.name} in the last 30 days, below the agreement's volume minimum of ${usd(s.volume_minimum_cents)}`,
      );
    }
  }
  const expires = profile.insurance_expires_on;
  if (expires !== null) {
    if (expires <= today) out.push({ lender: null, lenderId: null, text: `Insurance expired ${dayWords(expires)}` });
    else if (daysBetween(today, expires) <= UPKEEP_DUE_DAYS) out.push({ lender: null, lenderId: null, text: `Insurance expires ${dayWords(expires)}` });
  }
  return out;
}

// Funding HQ's "Needs you" lines (Task 98-3a, audit S9), besides the state deadlines (they carry their own buttons): a vault alert first (who,
// when and how many, never what was opened), then each stuck file with all its reasons, then upkeep. Each line has one button to the place
// that fixes it.
export function fundingNeeds(
  clientId: number,
  { stuck, upkeep, bursts, timeZone }: {
    stuck: { id: number; name: string; stage: string; reasons: string[] }[];
    upkeep: ReturnType<typeof upkeepAlerts>;
    bursts: { key: string; who: string; hour: string; opens: number }[];
    timeZone: string;
  },
): AttentionItem[] {
  const base = `/clients/${clientId}`;
  return [
    ...bursts.map((b): AttentionItem => ({
      key: `vault-${b.key}`,
      kind: "vault_alert",
      tone: "danger",
      who: "Vault alert",
      title: b.who,
      sentence: `${b.opens} vault opens in the hour from ${formatDateTime(b.hour, timeZone)}. More than 20 in one hour is flagged.`,
      action: { label: "Open the vault log", href: `${base}/settings/vault-log` },
    })),
    ...stuck.map((f): AttentionItem => ({
      key: `stuck-${f.id}`,
      kind: "funding_stuck",
      tone: "warning",
      who: f.stage,
      title: f.name,
      sentence: `${f.reasons.join(". ")}.`,
      action: { label: "Open the file", href: `${base}/opportunities/${f.id}` },
    })),
    ...upkeep.map((u, i): AttentionItem => ({
      key: `upkeep-${i}`,
      kind: "upkeep",
      tone: "info",
      who: "Upkeep",
      title: u.lender ?? "Broker profile",
      sentence: `${u.text}.`,
      action: u.lenderId === null ? { label: "Open the broker profile", href: `${base}/funding/profile` } : { label: "Open the lender", href: `${base}/funding/lenders/${u.lenderId}` },
    })),
  ];
}

// ---------------------------------------------------------------- Funding HQ's reads (Task F1-2c, funding spec §17.2)

// What public.funding_hq_route returns (its migrations, 20261108125618_funding_f1_hq.sql and 20261108160327_funding_f1_hq_fix.sql, say what
// each key counts). Money in cents, dates "YYYY-MM-DD" on the client's calendar. funded_month.cents and late_commissions come only to holders
// of the money grant: absent, not null, for everyone else.
export type HqRoute = {
  today: string;
  money: boolean;
  open: { files: number; asked_cents: number };
  phases: {
    phase: Phase;
    files: number;
    asked_cents: number;
    stages: { key: string; name: string; files: number }[];
    stuck: number; // stuck by any of stuckReasons' rules (INV §2.6)
    oldest_days: number | null;
  }[];
  funded_month: { files: number; cents?: number };
  // oldest: the stuck file with the most days in its stage, and why it is stuck (stuckReasons' reasons, in its order). Days run from
  // stuckReasons' stage clock (funding_files' entered_stage_at), null when the file has none (then "stage" is never among its reasons).
  stuck: {
    files: number;
    oldest: { opportunity_id: number; name: string; stage: string; phase: Phase; days: number | null; reasons: StuckReason[] } | null;
  };
  late_commissions?: {
    files: number;
    newest: { opportunity_id: number; name: string; lender: string; cents: number; due_on: string; late_on: string } | null;
  };
  needs: {
    new_applications: number;
    message_fallbacks: number;
    broker_address_missing: boolean;
    // from 90 days back to 30 days ahead [A]; F2-F: none a renewal deal names or whose own funding is paid off, each with how far it is paid
    // down (renewals.ts hqPaidDown words it)
    renewals: { opportunity_id: number; name: string; check_on: string; lender: string | null; paid_bp: number | null; paid_pct: number | null; basis: "estimate" | "confirmed" | null; confirmed_on: string | null }[];
    renewals_older: number; // checks more than 90 days back
  };
};

// public.funding_hq_money (the money grant only): one row per month of the period, by the month the files funded.
export type HqMoney = {
  months: {
    month: string; // YYYY-MM
    files: number;
    funded_cents: number;
    promised_cents: number;
    not_stated: number; // commissions whose agreement states no amount
    paid_cents: number;
    late_files: number;
    late_cents: number;
    clawback_cents: number;
    not_due_cents: number;
  }[];
  to_invoice: { files: number; cents: number };
};

// public.funding_scorecard: per lender over the submissions sent in the period; the money keys only for holders of the money grant.
export type HqScorecard = {
  lenders: ({
    lender_id: number;
    name: string;
    status: LenderStatus;
    sent: number;
    approved: number;
    median_days_to_decision: number | null;
    funded_files: number;
  } & Partial<{
    funded_cents: number;
    promised_cents: number;
    not_stated: number;
    paid_cents: number;
    late_files: number;
    late_cents: number;
    short_files: number;
    short_cents: number;
    clawback_cents: number;
  }>)[];
};

type Rpc = { data: unknown; error: { code?: string } | null };

// A failed read is an error page, as every page read is (src/lib/data/load.ts): only its code is logged, since the message can carry row
// values. The page reads the money only for money-grant holders and the route and scorecard only with the lender hub, so a refusal here is
// a fault, not a state to show.
function answer<T>(result: Rpc, what: string): T {
  if (result.error) {
    console.error(`could not ${what}`, { code: result.error.code });
    throw new Error(`Could not ${what}.`);
  }
  return result.data as T;
}

/** The route, the sentence's facts and "needs you"; `owner` keeps one owner's files (All processors). */
export const hqRoute = async (db: SupabaseClient<Database>, clientId: number, owner: string | null = null): Promise<HqRoute> =>
  answer(await db.rpc("funding_hq_route", { p_client_id: clientId, p_owner: owner ?? undefined }), "load Funding HQ's route");

/** Commissions promised and paid, by the month the files funded, from `from` to `to` (YYYY-MM-DD). */
export const hqMoney = async (db: SupabaseClient<Database>, clientId: number, from: string, to: string): Promise<HqMoney> =>
  answer(await db.rpc("funding_hq_money", { p_client_id: clientId, p_from: from, p_to: to }), "load Funding HQ's money");

/** The lender scorecard over the submissions sent from `from` to `to`. */
export const hqScorecard = async (db: SupabaseClient<Database>, clientId: number, from: string, to: string): Promise<HqScorecard> =>
  answer(await db.rpc("funding_scorecard", { p_client_id: clientId, p_from: from, p_to: to }), "load the lender scorecard");

/** The board the route's stops open: one phase of the Business funding pipeline (`pipelineId`; the first pipeline when there is none). */
export const fundingBoardHref = (clientId: number, pipelineId: number | null, phase: Phase) =>
  `/clients/${clientId}/pipelines?${pipelineId === null ? "" : `pipeline=${pipelineId}&`}phase=${phase}`;

// The stuck card's words for each reason; the stage reason is "N days in <stage>".
const STUCK_WORDS: Record<Exclude<StuckReason, "stage">, string> = {
  no_decision: "No lender decision after the follow-up time",
  documents: `Documents incomplete more than ${DOCS_COMPLETE_DAYS} days after the link`,
  stip: "A lender condition is overdue",
  offer_expiring: `An offer expires within ${OFFER_EXPIRING_DAYS} days and the client has not chosen`,
};
// One card per renewal check up to this many, all listed; else one card that counts them (review M1).
const RENEWAL_CARDS = 3;

// "N things need you" (§17.2 item 3), one card and one action each, in the spec's order: the stuck file that has waited longest, the newest
// late commission (money grant), the renewal checks (one card each, or one summary card for more than 3 or any older than 90 days), the new
// online applications, the messages that fell back to a task and a missing business address. No registrations item and no state rule
// (Renan, 2026-11-07). Numbers waiting to be confirmed come with F1-10.
// `pipelineId`: the client's Business funding pipeline, whose board the new applications card opens at Apply (Task QF-2, QA-1 F2).
export function hqNeeds(clientId: number, route: HqRoute, pipelineId: number | null = null): AttentionItem[] {
  const base = `/clients/${clientId}`;
  const file = (id: number) => `${base}/opportunities/${id}`;
  const { stuck, late_commissions: late, needs } = route;
  const out: AttentionItem[] = [];
  if (stuck.oldest) {
    const s = stuck.oldest;
    out.push({
      key: `stuck-${s.opportunity_id}`,
      kind: "funding_stuck",
      tone: "warning",
      who: s.stage,
      title: s.name,
      sentence: `${s.reasons.map((r) => (r === "stage" ? `${s.days} days in ${s.stage}` : STUCK_WORDS[r])).join(". ")}.${
        stuck.files > 1 ? ` ${plural(stuck.files - 1, "more file is", "more files are")} stuck.` : ""
      }`,
      action: { label: "Open the file", href: file(s.opportunity_id) },
    });
  }
  if (late?.newest) {
    const l = late.newest;
    const more = late.files > 1 ? ` ${plural(late.files - 1, "more is", "more are")} late.` : "";
    out.push({
      key: `late-${l.opportunity_id}`,
      kind: "payment_problem",
      tone: "danger",
      who: l.lender,
      title: l.name,
      sentence: `${usd(l.cents)} commission, late since ${dayWords(addDays(l.late_on, 1))}.${more}`,
      action: { label: "Record the payout", href: file(l.opportunity_id) },
    });
  }
  const older = needs.renewals_older;
  if (needs.renewals.length > RENEWAL_CARDS || older > 0) {
    const past = needs.renewals.filter((r) => r.check_on < route.today).length + older;
    const due = needs.renewals.length + older - past;
    out.push({
      key: "renewals",
      kind: "renewal_due",
      tone: "info",
      who: "Renewal checks",
      title: plural(past + due, "renewal check"),
      // 30 days: the route's window for checks ahead [A]
      sentence: `${[past > 0 ? `${past} past due` : "", due > 0 ? `${due} due within 30 days` : ""].filter(Boolean).join(" and ")}.`,
      action: { label: "See the renewals", href: `${base}/funding#renewals` },
    });
  } else {
    for (const r of needs.renewals) {
      out.push({
        key: `renewal-${r.opportunity_id}`,
        kind: "renewal_due",
        tone: "info",
        who: r.lender ?? "Renewal check",
        title: r.name,
        sentence: r.check_on < route.today ? `Renewal check was due ${dayWords(r.check_on)}.` : `Renewal check due ${dayWords(r.check_on)}.`,
        action: { label: "Open the file", href: file(r.opportunity_id) },
      });
    }
  }
  const n = needs.new_applications;
  if (n > 0) {
    out.push({
      key: "new-applications",
      kind: "overdue_work",
      tone: "info",
      who: "Online application",
      title: plural(n, "new application"),
      sentence: `${plural(n, "file")} from the online application ${n === 1 ? "waits" : "wait"} in New Application.`,
      action: { label: "Open the deals", href: fundingBoardHref(clientId, pipelineId, "apply") },
    });
  }
  const m = needs.message_fallbacks;
  if (m > 0) {
    out.push({
      key: "message-fallbacks",
      kind: "overdue_work",
      tone: "warning",
      who: "Client messages",
      title: "Messages that fell back to a task",
      sentence: `${plural(m, "client message")} could not be sent and ${m === 1 ? "waits as a task" : "wait as tasks"}.`,
      action: { label: "Open the tasks", href: `/tasks?client=${clientId}` },
    });
  }
  if (needs.broker_address_missing) {
    out.push({
      key: "broker-address",
      kind: "upkeep",
      tone: "warning",
      who: "Broker profile",
      title: "No business address",
      sentence: FOOTER_MISSING,
      action: { label: "Open the broker profile", href: `${base}/funding/profile` },
    });
  }
  return out;
}

// ---------------------------------------------------------------- Task F1-3b: numbers waiting to be confirmed (the data; F1-10 draws the card)

const FIGURE_COUNT = 6; // the reader's six numbers (statements.ts FigureKey), each with its own Confirm (§16.4)
const PAGE_ROWS = 1_000; // PostgREST's row limit: the reads come in pages of it, so no client's list is cut short

export type FiguresWaitingDeal = { opportunity_id: number; name: string; waiting: number; since: string };
type WaitingRead = { opportunity_id: number; name: string; status: string; read_at: string | null; discarded_at: string | null };

/**
 * The open deals whose statement numbers wait for a person (§16.4, F1-10's card): a deal with a saved read waits while fewer than its six
 * numbers were confirmed since its newest read was saved or discarded (`since`); `waiting` is how many. The oldest wait first. Pure.
 */
export function figuresWaitingFrom(reads: WaitingRead[], figures: { opportunity_id: number; confirmed_at: string }[]): FiguresWaitingDeal[] {
  const deals = new Map<number, { name: string; live: boolean; at: number; since: string }>();
  for (const r of reads) {
    const when = r.status === "discarded" ? r.discarded_at : r.read_at;
    const at = when ? Date.parse(when) : -Infinity;
    const deal = deals.get(r.opportunity_id) ?? { name: r.name, live: false, at: -Infinity, since: "" };
    deals.set(r.opportunity_id, { name: deal.name, live: deal.live || r.status === "read", ...(at > deal.at ? { at, since: when! } : { at: deal.at, since: deal.since }) });
  }
  return [...deals]
    .filter(([, deal]) => deal.live)
    .map(([opportunity_id, deal]) => ({
      opportunity_id,
      name: deal.name,
      waiting: FIGURE_COUNT - figures.filter((f) => f.opportunity_id === opportunity_id && Date.parse(f.confirmed_at) >= deal.at).length,
      since: deal.since,
    }))
    .filter((deal) => deal.waiting > 0)
    .sort((a, b) => Date.parse(a.since) - Date.parse(b.since) || a.opportunity_id - b.opportunity_id);
}

// Every row of a read, page by page.
async function everyRow<T>(page: (from: number, to: number) => PromiseLike<Rpc>, what: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const batch = answer<T[]>(await page(from, from + PAGE_ROWS - 1), what);
    rows.push(...batch);
    if (batch.length < PAGE_ROWS) return rows;
  }
}

/** Funding HQ's numbers waiting to be confirmed, with the caller's client: only a vault holder reads statement rows (G1), so others get none. */
export async function figuresWaiting(db: SupabaseClient<Database>, clientId: number): Promise<{ files: number; deals: FiguresWaitingDeal[] }> {
  const [reads, figures] = await Promise.all([
    everyRow<{ opportunity_id: number; status: string; read_at: string | null; discarded_at: string | null; opportunities: { name: string } }>(
      (from, to) =>
        db
          .from("statement_reads")
          .select("opportunity_id, status, read_at, discarded_at, opportunities!inner(name, status)")
          .eq("client_id", clientId)
          .in("status", ["read", "discarded"])
          .eq("opportunities.status", "open")
          .order("id")
          .range(from, to),
      "load the statement reads",
    ),
    everyRow<{ opportunity_id: number; confirmed_at: string }>(
      (from, to) => db.from("statement_figures").select("opportunity_id, confirmed_at").eq("client_id", clientId).order("id").range(from, to),
      "load the confirmed numbers",
    ),
  ]);
  const deals = figuresWaitingFrom(reads.map((r) => ({ ...r, name: r.opportunities.name })), figures);
  return { files: deals.length, deals };
}
