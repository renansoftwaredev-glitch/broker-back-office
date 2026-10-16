// Funding HQ in words (Funding Task 28, spec §9.3; FB §7): stuck files, the tiles, the lender scorecard and upkeep, from the rows of
// public.funding_files() and public.funding_lender_stats(). Pure: the page and the Agency HQ loader import it.
//  * Every clock reads a stored time (carry 1). "N days" counts calendar days from the client's today, and a stored time is first put
//    on the client's calendar (carry 2): each row carries its client's time_zone and today.
//  * The scorecard shows components only, never a combined score; a rate reads "3 of 5 (60%)", or "no submissions" (carry 7).
import { formatDateTime, plural } from "@/lib/format";
import type { AttentionItem } from "@/lib/hq/attention";
import { usd } from "@/lib/proposals/figure";
import { daysBetween, localDate } from "@/lib/time";
import { dayWords, lenderStatusWords } from "./lenders";
import type { LenderStatus } from "./match";
import { declineWords } from "./offers";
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
