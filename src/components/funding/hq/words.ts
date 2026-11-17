// Funding HQ in words (Task F1-9, funding spec §17.2): the scorecard's period and All processors read from the address, the header's time,
// the headline's sentence and facts, each stop's line, the commissions by month, the renewals and the scorecard's rows, from the reads F1-2c
// built (src/lib/funding/hq.ts). Pure. Money is words only where the read gave it: funding_hq_route and funding_scorecard leave the money
// keys out for a member without the money grant (absent, never null), and so does every function here.
import { dayIn, formatCount, plural } from "@/lib/format";
import type { Part } from "@/lib/funding/headline";
import { type FiguresWaitingDeal, type HqMoney, type HqRoute, type HqScorecard, hqNeeds, type LenderStat, upkeepAlerts } from "@/lib/funding/hq";
import type { AttentionItem } from "@/lib/hq/attention";
import { dayWords } from "@/lib/funding/lenders";
import type { LenderStatus } from "@/lib/funding/match";
import { usd } from "@/lib/proposals/figure";
import { addDays, cityOf, daysBetween } from "@/lib/time";

// The page's fixed words (each passes the claims check).
export const HQ_WORDS = {
  routeLabel: "Open files by phase",
  processor: "Processor",
  allProcessors: "All processors",
  formerMember: "Someone no longer on this client",
  newDeal: "New deal",
  // F2-H (Nice to have 1): the public online application, to share
  applyLink: "Your online application",
  applyLinkLead: "Share this link on your website or in an email. Each application opens a file here.",
  applyLinkCopy: "Copy the online application link",
  needs: "Needs you",
  money: "Commissions, promised and paid",
  moneyLead: "By the month the files funded, this year. Promised comes from each lender agreement and stays an estimate until paid.",
  moneyCaption: "Commissions by the month the files funded",
  moneyNone: "No file funded this year yet.",
  promised: "Promised",
  paid: "Paid",
  renewals: "Renewals coming due",
  renewalsLead: "Funded files whose renewal check is due within 30 days, or was due in the last 90.",
  renewalsEmpty: "No renewal check is due in the next 30 days.",
  scorecard: "Lender scorecard",
  scorecardLead: "Submissions sent in the period. Each part on its own, never one combined score.",
  from: "From",
  to: "To",
  periodRefused: "Those dates could not be read as a period, so the scorecard shows Jan 1 to today.",
  noLenders: "No lender to show yet. Lenders you add show here.",
  moneyHidden: "Commission columns show only to people with money access.",
  joinLead: "Its requirements match your broker profile.", // UI-1 (EN858): the word Programs uses
  join: "Start the application",
  joinNone: "No program is open to you now. Programs says what each one still needs.",
  noHub: "The route, the commissions and the lender scorecard come with the lender hub, which is not on this client's plan.",
  feesOwed: "Fees owed",
  feesOwedLead: "Fees from funded files not paid yet, oldest due first.",
  feesOwedEmpty: "No fee is waiting for payment.",
  feesOwedCaption: "Fees owed, oldest due first",
  lateMeaning: "Late fee so far: the business days late times the agreed late fee, up to its cap. It is owed once added on the deal.",
} as const;

// ---------------------------------------------------------------- the address

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// a real calendar day: "2025-02-30" rolls over to March, "2025-13-01" is no date at all, and year 0000 is one JavaScript reads but Postgres
// refuses ("date/time field value out of range"; fix round 1 M1), so the reads would turn the page into an error
function isDay(text: string): boolean {
  const day = new Date(`${text}T00:00:00Z`);
  return DAY.test(text) && text >= "0001-01-01" && !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === text;
}
const MAX_PERIOD_DAYS = 3_660; // the reads' own cap (private.funding_hq_period)

/** The scorecard's period from the address: Jan 1 to today when none is given; one the reads would refuse falls back to that and says so. */
export function hqPeriod(from: string | undefined, to: string | undefined, today: string): { from: string; to: string; refused: boolean } {
  const fallback = { from: `${today.slice(0, 4)}-01-01`, to: today };
  if (!from && !to) return { ...fallback, refused: false };
  if (from && to && isDay(from) && isDay(to) && from <= to && daysBetween(from, to) <= MAX_PERIOD_DAYS) return { from, to, refused: false };
  return { ...fallback, refused: true };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** All processors' choice from the address: a user id, else nobody (every owner). */
export const hqOwner = (raw: string | undefined): string | null => (raw && UUID.test(raw) ? raw : null);

const shortDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** "Jan 1 – Nov 9, 2026"; the year on both ends when they differ. */
export function periodWords({ from, to }: { from: string; to: string }): string {
  return from.slice(0, 4) === to.slice(0, 4) ? `${shortDay.format(new Date(from))} – ${dayWords(to)}` : `${dayWords(from)} – ${dayWords(to)}`;
}

// ---------------------------------------------------------------- the header and the headline card

/** "Nov 6, 2026, 9:40 AM · New York time": now on the client's calendar and clock. */
export const asOfWords = (now: Date, timeZone: string): string =>
  `${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone }).format(now)} · ${cityOf(timeZone)} time`;

const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const monthName = (yearMonth: string) => monthFormat.format(new Date(`${yearMonth.slice(0, 7)}-01T12:00:00Z`));

/** The month in one sentence (§17.2 item 2, R8): dollars for money-grant holders, a count for everyone else. */
export function headlineSentence(route: HqRoute): string {
  const { files, cents } = route.funded_month;
  const month = monthName(route.today);
  if (files === 0) return `Nothing funded yet in ${month}.`;
  return cents !== undefined && cents > 0 ? `${usd(cents)} funded so far in ${month}.` : `${plural(files, "file")} funded so far in ${month}.`;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * The facts line, from the route only, a part with no data left out: the open files and the dollars asked; the oldest stuck file (C437:
 * "has sat N days in <stage>" only when the stage is among its reasons, else the needs-you card's words for its first reason); the newest
 * late commission, which the route gives money-grant holders only. `boards`: each funding pipeline's board, its open files and its word
 * (UI-1, EN858; fix round 1, EN860 M1): the count opens the one board that holds the open files, else it is split by pipeline ("16 files
 * are open (14 business, 2 personal)"), each part opening its own board, so every link's count is its board's.
 */
export type FilesBoard = { href: string; files: number; word: string };
export function headlineFacts(clientId: number, route: HqRoute, boards: FilesBoard[] = []): Part[][] {
  const { files, asked_cents: asked } = route.open;
  const holding = boards.filter((b) => b.files > 0);
  const lines: Part[][] = [
    files === 0
      ? [{ text: "No files are open." }]
      : [
          { text: plural(files, "file"), strong: true, ...(holding.length === 1 ? { href: holding[0]!.href } : {}) },
          { text: ` ${files === 1 ? "is" : "are"} open` },
          ...(holding.length > 1
            ? [{ text: " (" }, ...holding.flatMap((b, i) => [...(i > 0 ? [{ text: ", " }] : []), { text: `${formatCount(b.files)} ${b.word}`, href: b.href }]), { text: ")" }]
            : []),
          ...(asked > 0 ? [{ text: " with " }, { text: usd(asked), strong: true as const }, { text: " asked" }] : []),
          { text: "." },
        ],
  ];
  const oldest = route.stuck.oldest;
  if (oldest) {
    const lead = route.stuck.files === 1 ? "One" : `${formatCount(route.stuck.files)} are stuck. The oldest`;
    if (oldest.reasons.includes("stage") && oldest.days !== null) {
      lines.push([{ text: `${lead} has sat ${plural(oldest.days, "day")} in ${oldest.stage}.` }]);
    } else {
      // the stuck card's sentence leads with its reasons, joined by ". " (hqNeeds); its first is the one to say here
      const card = hqNeeds(clientId, route).find((item) => item.kind === "funding_stuck");
      const why = card?.sentence.split(". ")[0]?.replace(/\.$/, "");
      if (why) lines.push([{ text: `${lead} is stuck: ${lowerFirst(why)}.` }]);
    }
  }
  const late = route.late_commissions?.newest;
  if (late) {
    lines.push([
      { text: `${late.lender} owes a ` },
      { text: usd(late.cents), strong: true },
      { text: ` commission, late since ${dayWords(addDays(late.late_on, 1))}.` },
    ]);
  }
  return lines;
}

// A stage's files in a stop's line ("3 new, 2 pre-qualified"); a stage a client added keeps its own name.
const STAGE_WORDS: Record<string, string> = {
  new_application: "new",
  pre_qualified: "pre-qualified",
  docs_needed: "waiting on documents",
  docs_complete: "documents in",
  in_review: "in review",
  readiness_review: "in review",
  matching: "matching",
  submitted: "sent",
  soft_pull_shopping: "shopping",
  client_confirmed: "confirmed",
  applied: "applied",
  decisions_in: "choosing",
  offer_accepted: "accepted",
  closing: "closing",
};

/**
 * A stop's line on the route (MC: "3 new, 2 pre-qualified" · "1 stuck, 9 days" · "oldest 3 days" · "1 closing; 3 funded this month"): its
 * stuck files and the most days a file has sat in its stage; else its stages' files when it spans more than one; else its oldest file. Funded
 * adds this month's funded files (the route's funded_month, so it follows All processors too).
 */
export function phaseLine(p: HqRoute["phases"][number], fundedThisMonth: number): string {
  const stages = () => p.stages.map((s) => `${formatCount(s.files)} ${STAGE_WORDS[s.key] ?? lowerFirst(s.name)}`).join(", ");
  const line =
    p.files === 0
      ? "None open"
      : p.stuck > 0
        ? `${formatCount(p.stuck)} stuck${p.oldest_days === null ? "" : `, ${plural(p.oldest_days, "day")}`}`
        : p.stages.length > 1 || p.phase === "funded" || p.oldest_days === 0
          ? stages()
          : p.oldest_days === null
            ? plural(p.files, "file")
            : `oldest ${plural(p.oldest_days, "day")}`;
  return p.phase === "funded" ? `${line}; ${formatCount(fundedThisMonth)} funded this month` : line;
}

// ---------------------------------------------------------------- commissions, promised and paid (money grant)

export type LedgerRow = {
  month: string; // YYYY-MM
  label: string; // "November", or "December 2025" when the period spans two years
  note: string | null; // "so far" for the current month
  funded: string;
  files: number;
  promised: string;
  promisedNotes: string[];
  paid: string;
  paidNotes: { text: string; late: boolean }[];
  bars: { promised: number; paid: number }; // widths in % of the largest figure of the period
};

/**
 * One row a month (§17.2 item 4): funded; promised, an estimate until paid, "not stated" where an agreement states none; paid, and what is
 * late, clawed back or not due. The months before the first with a file or a figure are left out (none at all: no rows), so January's
 * zeros do not fill November's table; an empty month after it stays, as a month with nothing funded.
 */
export function ledgerRows(money: HqMoney, today: string): LedgerRow[] {
  const empty = (m: HqMoney["months"][number]) =>
    m.files === 0 && m.promised_cents === 0 && m.not_stated === 0 && m.paid_cents === 0 && m.late_cents === 0 && m.clawback_cents === 0 && m.not_due_cents === 0;
  const first = money.months.findIndex((m) => !empty(m));
  const months = first === -1 ? [] : money.months.slice(first);
  const years = new Set(months.map((m) => m.month.slice(0, 4)));
  const top = Math.max(0, ...months.flatMap((m) => [m.promised_cents, m.paid_cents]));
  const width = (cents: number) => (top === 0 ? 0 : Math.round((100 * cents) / top));
  return months.map((m) => {
    const unstatedOnly = m.promised_cents === 0 && m.not_stated > 0;
    const paidNotes = [
      ...(m.promised_cents > 0 && m.paid_cents >= m.promised_cents && m.late_cents === 0 && m.clawback_cents === 0 ? [{ text: "all", late: false }] : []),
      ...(m.clawback_cents > 0 ? [{ text: `${usd(m.clawback_cents)} clawback`, late: false }] : []),
      ...(m.late_cents > 0 ? [{ text: `${usd(m.late_cents)} late`, late: true }] : []),
      ...(m.not_due_cents > 0 ? [{ text: `${usd(m.not_due_cents)} not due yet`, late: false }] : []),
    ];
    return {
      month: m.month,
      label: years.size > 1 ? `${monthName(m.month)} ${m.month.slice(0, 4)}` : monthName(m.month),
      note: m.month === today.slice(0, 7) ? "so far" : null,
      funded: usd(m.funded_cents),
      files: m.files,
      promised: unstatedOnly ? "Not stated" : usd(m.promised_cents),
      promisedNotes: unstatedOnly ? [] : [...(m.promised_cents > m.paid_cents ? ["estimate"] : []), ...(m.not_stated > 0 ? [`${m.not_stated} not stated`] : [])],
      paid: usd(m.paid_cents),
      paidNotes,
      bars: { promised: width(m.promised_cents), paid: width(m.paid_cents) },
    };
  });
}

// ---------------------------------------------------------------- Fees owed (F2-A, funding F-2 spec §5.2 (g), §5.4; money grant)

/** A row of public.funding_fees_owed: a fee line not paid or void, with the late fee so far as of the client's today (the generated types
 * mark every column of a function's rows non-null; these may be null). */
export type FeeOwed = {
  fee_id: number;
  opportunity_id: number;
  business: string;
  status: string;
  amount_cents: number;
  late_fee_cents: number;
  paid_cents: number | null;
  owed_cents: number;
  due_on: string | null;
  invoiced_on: string | null;
  late_days: number;
  late_so_far_cents: number;
};

const businessDays = (n: number) => plural(n, "business day");
const feeHref = (clientId: number, dealId: number) => `/clients/${clientId}/opportunities/${dealId}#phase-funded`;
// late and still counting: the fee itself not fully paid (once it is, only its late fee is owed)
const lateNow = (f: FeeOwed) => f.late_days > 0 && (f.paid_cents ?? 0) < f.amount_cents;

/**
 * Fees owed, oldest due first (the read's order): the business, the fee (and what is owed when it differs), due or late or not billed, the
 * late fee so far (and whether it is added), and the next action on the deal: Record the bill you sent, else Mark paid.
 */
export function feesOwedRows(clientId: number, fees: FeeOwed[]) {
  return fees.map((f) => ({
    key: f.fee_id,
    business: f.business,
    fee: f.owed_cents === f.amount_cents ? `${usd(f.amount_cents)} fee` : `${usd(f.amount_cents)} fee · ${usd(f.owed_cents)} owed`,
    // fix round 1 (EN894, minor 6): the fee itself paid and its late fee still owed is Part paid, as the headline and the Money section say
    when: lateNow(f)
      ? `Late ${businessDays(f.late_days)}`
      : (f.paid_cents ?? 0) > 0
        ? "Part paid"
        : f.status === "to_invoice"
          ? "Not billed yet"
          : f.due_on
            ? `Due ${dayWords(f.due_on)}`
            : "No due date",
    late: f.late_so_far_cents > 0 ? `Late fee so far ${usd(f.late_so_far_cents)}${f.late_fee_cents < f.late_so_far_cents ? " · not added yet" : ""}` : null,
    action: { label: f.status === "to_invoice" ? "Record the bill you sent" : "Mark paid", href: feeHref(clientId, f.opportunity_id) },
  }));
}

/** The needs-you card: the fees late or not billed yet, the most pressing named (the oldest late one, else the oldest not billed). */
export function feesOwedCard(fees: FeeOwed[]): AttentionItem | null {
  const todo = fees.filter((f) => f.status === "to_invoice" || lateNow(f));
  const late = todo.find(lateNow);
  const first = late ?? todo[0];
  if (!first) return null;
  return {
    key: "fees-owed",
    kind: "overdue_work",
    tone: late ? "warning" : "info",
    who: HQ_WORDS.feesOwed,
    title: `${plural(todo.length, "fee")} to bill or collect`,
    sentence: late ? `${first.business}'s ${usd(first.amount_cents)} fee is ${businessDays(first.late_days)} late.` : `${first.business}'s ${usd(first.amount_cents)} fee is not billed yet.`,
    action: { label: "See the fees", href: "#fees-owed" },
  };
}

// ---------------------------------------------------------------- lender upkeep (existing alerts, kept on Needs you)

/**
 * The upkeep lines (upkeepAlerts' rules and words). Fix round 1 M4 (EN719, ruled): a lender's 30-day funded dollars and its agreement's
 * volume minimum are money, so a member without the money grant reads that funding with the lender is below its minimum, with no figure;
 * the other lines (contact, review, insurance) are the same for everyone, in upkeepAlerts' order.
 */
export function upkeepLines(stats: LenderStat[], profile: { insurance_expires_on: string | null }, today: string, money: boolean): ReturnType<typeof upkeepAlerts> {
  if (money) return upkeepAlerts(stats, profile, today);
  return [
    ...stats.flatMap((s) => [
      ...upkeepAlerts([{ ...s, volume_minimum_cents: null }], { insurance_expires_on: null }, today),
      ...(s.status === "active" && s.volume_minimum_cents !== null && s.funded_30d_cents < s.volume_minimum_cents
        ? [{ lender: s.name, lenderId: s.lender_id, text: `Funding with ${s.name} in the last 30 days is below the agreement's volume minimum` }]
        : []),
    ]),
    ...upkeepAlerts([], profile, today),
  ];
}

// ---------------------------------------------------------------- next lender to join

/**
 * "Next lender to join" (§17.2 item 7; fix round 1 I2): from Programs' Open now group in its own order, the first program whose application
 * is not started (no tracker deal) and whose lender is a prospect, never one the client is applying to, works with, has paused or has
 * offboarded; a lender row the viewer cannot read leaves the program's own name. `more`: the other programs offered so.
 */
export function nextProgram(open: { id: number; name: string; opportunity_id: number | null; lender: { name: string; status: LenderStatus | string } | null }[]): {
  program: { id: number; name: string; lender: string } | null;
  more: number;
} {
  const offered = open.filter((p) => p.opportunity_id === null && (p.lender === null || p.lender.status === "prospect"));
  const first = offered[0];
  return { program: first ? { id: first.id, name: first.name, lender: first.lender?.name ?? first.name } : null, more: Math.max(0, offered.length - 1) };
}

// ---------------------------------------------------------------- renewals coming due

/** "Check Nov 10, 2026", or "Check was due Nov 3, 2026" once the day has passed. */
export const renewalWhen = (checkOn: string, today: string): string => (checkOn < today ? `Check was due ${dayWords(checkOn)}` : `Check ${dayWords(checkOn)}`);

/** The checks the route counts but does not list (more than 90 days past due [A], F1-2c's window). */
export const olderLine = (n: number): string | null => (n === 0 ? null : `and ${plural(n, "older check")}, more than 90 days past due`);

// ---------------------------------------------------------------- the lender scorecard

export type ScoreRow = {
  lenderId: number;
  name: string;
  rate: string; // "63%", or "No submissions"
  rateOf: string | null; // "15 of 24"
  ratePercent: number;
  days: string; // the median days from sent to the lender's decision
  funded: string; // "11 files"
  money?: { funded: string; promised: string; paid: string; lateOrShort: { text: string; late: boolean }[]; clawbacks: string };
};

/** The scorecard's rows (§17.2 item 6): components only, never a combined score; `money` only where the read gave the money keys. */
export function scoreRows(card: HqScorecard): ScoreRow[] {
  return card.lenders.map((l) => {
    const percent = l.sent === 0 ? 0 : Math.round((100 * l.approved) / l.sent);
    const median = l.median_days_to_decision;
    const row: ScoreRow = {
      lenderId: l.lender_id,
      name: l.name,
      rate: l.sent === 0 ? "No submissions" : `${percent}%`,
      rateOf: l.sent === 0 ? null : `${l.approved} of ${l.sent}`,
      ratePercent: percent,
      days: median === null ? "No decisions yet" : `${+median.toFixed(1)} ${median === 1 ? "day" : "days"}`,
      funded: l.funded_files === 0 ? "None" : plural(l.funded_files, "file"),
    };
    if (l.funded_cents === undefined) return row;
    const promised = l.promised_cents ?? 0;
    return {
      ...row,
      money: {
        funded: usd(l.funded_cents),
        promised: promised === 0 && (l.not_stated ?? 0) > 0 ? "Not stated" : usd(promised),
        paid: usd(l.paid_cents ?? 0),
        lateOrShort: [
          ...((l.late_cents ?? 0) > 0 ? [{ text: `${usd(l.late_cents!)} late`, late: true }] : []),
          ...((l.short_cents ?? 0) > 0 ? [{ text: `${usd(l.short_cents!)} short`, late: true }] : []),
        ],
        clawbacks: (l.clawback_cents ?? 0) > 0 ? usd(l.clawback_cents!) : "None",
      },
    };
  });
}

// ---------------------------------------------------------------- Task F1-10: numbers waiting to be confirmed (§17.2 item 3)

/**
 * The card for the statement numbers waiting for a person (F1-3b's figuresWaiting, oldest first): the file that has waited longest, how many
 * of its six numbers wait and since when (the client's calendar), how many more files wait, and one action, that deal's Review. Only a
 * vault holder reads statement rows (G1), so for anyone else the list is empty and there is no card.
 */
export function figuresCard(clientId: number, waiting: readonly FiguresWaitingDeal[], timeZone: string): AttentionItem | null {
  const [oldest] = waiting;
  if (!oldest) return null;
  const more = waiting.length > 1 ? ` ${plural(waiting.length - 1, "more file waits", "more files wait")}.` : "";
  return {
    key: `figures-${oldest.opportunity_id}`,
    kind: "overdue_work",
    tone: "info",
    who: "Statement numbers",
    title: oldest.name,
    sentence: `${plural(oldest.waiting, "number waits", "numbers wait")} to be confirmed since ${dayIn(oldest.since, timeZone)}.${more}`,
    action: { label: "Review the numbers", href: `/clients/${clientId}/opportunities/${oldest.opportunity_id}#phase-review` },
  };
}

/** Needs you with the card in §17.2's order: after the other needs, before a missing business address. */
export function withFigures(needs: AttentionItem[], card: AttentionItem | null): AttentionItem[] {
  if (!card) return needs;
  const at = needs.findIndex((item) => item.key === "broker-address");
  return at < 0 ? [...needs, card] : [...needs.slice(0, at), card, ...needs.slice(at)];
}
