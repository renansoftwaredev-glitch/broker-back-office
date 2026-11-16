// Sample data for the demo workspace (npm run demo:seed, scripts/seed-demo.ts), as pure functions of a seed and "now".
// The same seed, packs and instant always give the same plan; nothing here reads the clock, the environment or the database. (The vault
// helpers at the end draw random keys and IVs, as the app's own sealing does.)
//
// EVERYTHING BELOW IS SAMPLE DATA. The people are made up; emails are @example.com; phone numbers are in the reserved fictional range
// 555-0100 to 555-0199 (libphonenumber still calls them valid, so the app's phone check accepts them: tests/unit/scripts/demo-data.test.ts).
// Prices and values are labelled where they are chosen. Every date is computed from `now` in the client's own time zone, so a reset
// always looks fresh: new leads this week, deals won this month, tasks due today, tasks overdue by days, billing dates around today.
// The funding demo's lenders end in "(Demo)" and are fictional; every one of their figures is demo data.
// The workflow runs (demoWorkflows) are sample runs too: what the engine would have written for the switched-on templates, with every
// message recorded "Demo: not sent", as a demo agency's sends always are.
import { actionSpec } from "@/lib/automation/catalog";
import { isStatusOnly } from "@/lib/automation/content";
import { parseDefinition, walkNodes, type WorkflowDefinition, type WorkflowNode } from "@/lib/automation/definition";
import { failureTitle } from "@/lib/automation/describe";
import { type PlaceholderContext, renderText } from "@/lib/automation/placeholders";
import { CHECK_KEYS, type CheckKey, type DraftEvidence, type DraftFinding } from "@/lib/business-audit/checks";
import { detect } from "@/lib/business-audit/fingerprints";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { parsePage } from "@/lib/business-audit/parse";
import { type ObservationRow, personFindings, type TestRow } from "@/lib/business-audit/people";
import { siteFindings } from "@/lib/business-audit/site-rules";
import { checklistTasks } from "@/lib/checklists";
import type { Json, TablesInsert } from "@/lib/database.types";
import type { ReadinessInputs } from "@/lib/funding/readiness";
import type { FlagKind, StatementPeriod } from "@/lib/funding/statements";
import type { PackDefinition } from "@/lib/packs/schema";
import { clientCap, offerSetup, type UsageMetric } from "@/lib/plans/setup";
import { DEFAULT_OFFER, type PlanKey } from "@/lib/proposals/offer";
import { addDays, daysBetween, localDate, localPeriod, wallClockToIso } from "@/lib/time";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext, type VaultClass } from "@/lib/vault/files";
import type { HOW, InterviewAnswers } from "@/lib/business-audit/readiness-registry";
import AUDIT_FIXTURE from "./demo-audit.json" with { type: "json" }; // the attribute lets Node load it too
import HVAC_AUDIT_FIXTURE from "./demo-audit-hvac.json" with { type: "json" };

// ---------------------------------------------------------------- the plan

export type DemoContact = {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null; // E.164, 555-0100 to 555-0199
  source: string | null;
  tags: string[];
  custom: Record<string, unknown>; // in the form a person types it (money in dollars); the seed converts it with the client's field definitions
  createdAt: string;
  importedAt: string | null; // set when an import "created" the contact, so it is not a new lead
  mine: boolean; // owned by the demo owner
  // a lead that came in through the client's lead webhook ("Website form", demoWorkflows): the seed delivers it with webhook_delivery as the
  // inbound route does, which makes the contact (no owner, no import mark) and queues its "New lead" event
  delivered?: true;
};

export type DemoDeal = {
  name: string;
  pipeline: string; // pipeline key
  stage: string; // stage key
  status: "open" | "won" | "lost";
  valueCents: number;
  contact: number; // index into contacts
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  custom: Record<string, unknown>;
  mine: boolean;
  moves: { from: string; to: string; at: string }[]; // stage_change history, oldest first
};

export type DemoTask = {
  title: string;
  dueAt: string;
  doneAt: string | null;
  contact: number | null;
  deal: number | null; // index into deals
  checklist: { pipeline: string; stage: string; item: number } | null;
  createdAt?: string; // when a workflow made it (a stage checklist); otherwise the seed's own time
  unassigned?: boolean; // a workflow's checklist task goes to the deal's owner, and this deal has none
};

export type DemoNote = { text: string; at: string; contact: number; deal: number | null };

export type DemoConsent = { contact: number; channel: "sms" | "email"; status: "granted" | "revoked"; source: string; evidence: string; capturedAt: string };

// All amounts are SAMPLE figures; dates are "YYYY-MM-DD" in the client's time zone.
export type DemoBilling = {
  monthlyFeeCents: number;
  setupFeeCents: number;
  termMonths: number;
  startedOn: string;
  wentLiveOn: string | null;
  termEndsOn: string;
  status: "active" | "past_due";
  notes: string | null;
};

// What "we build your CRM around you" adds on top of a pack: a pipeline, fields and tags that belong to this client alone.
export type CustomBuild = {
  pipelines: { key: string; name: string; stages: { key: string; name: string; kind: "open" | "won" | "lost" }[] }[];
  fields: { object: "contact" | "opportunity"; key: string; label: string; type: "text" | "dropdown" | "money"; options?: string[] }[];
  tags: string[];
};

// A fictional lender of the funding demo (Funding Tasks 18 to 21). Its criteria are one row per product (FR41), each value sourced
// DEMO_SOURCE; its agreement states only `terms` (the rest reads "not stated"), with a placeholder signed file when `signedFile`.
export type DemoLender = {
  name: string;
  class: "term" | "mca" | "bank_sba";
  status: "active" | "paused"; // inserted with it: the status guard refuses a later direct write (Task 21)
  channel: "portal" | null;
  portalUrl: string | null;
  bansDoubleFunding: boolean;
  turnTimeHours: number | null;
  criteria: { product: string; values: Partial<TablesInsert<"lender_criteria">> }[];
  agreement: {
    signedOn: string;
    signedFile: boolean;
    terms: { notice_days?: number; term_months?: number; auto_renew?: boolean; clawback_days?: number; renewal_check_days?: number };
    commission: { product: string; rate_bp: number; basis: "funded_amount"; payout_days: number } | null;
  };
};

type AuthText = { title: string; body: string };

// What the funding demo adds on top of the client's contacts and deals (Funding Task 35); deals and contacts by index. The seed writes it
// through the app's own functions, as the demo owner where a member would act and as the link's routes do for the client.
export type DemoFunding = {
  verifiedOn: string; // the day every demo criterion is "verified"
  lenders: DemoLender[];
  texts: Record<"e_records" | "data_sharing" | "credit_pull" | "application" | "fee_terms", AuthText>; // published by the owner
  // The deal taken through every gate (tests/e2e/funding-hq.spec.ts): the link with the documents and the five authorizations naming the
  // lender (FR28), the package and its send, the lender's offer with its disclosure opened on the link before the client's choice (FR47,
  // FR48), accepted before funded (FR46b), then the funding confirmation and Mark funded (the fee line and the commission, Task 26).
  funded: {
    deal: number;
    lender: string;
    product: string;
    fundedCents: number;
    netDisbursedCents: number;
    fee: { fee_bp: number; fee_basis: "funded_amount" | "net_disbursed" }; // FX-0: the fee the client agrees to on the link (the fee consent)
    documents: { title: string; class: "bank_statement" }[]; // the client uploads them on the link
    offer: {
      amount_cents: number;
      net_disbursed_cents: number;
      total_repayment_cents: number;
      term_months: number;
      payment_cents: number;
      payment_frequency: string;
      rate_text: string;
      personal_guarantee: boolean;
      expires_on: string;
      basis_amount_cents: number;
    };
  };
  readiness: { contact: number; inputs: ReadinessInputs }[]; // save_readiness_inputs (FR38)
  desk: DemoDesk; // Task F1-8: the records that light up every F-1 screen
  // two tradelines of the business credit deal, each with a verified report that has a date and a source (FR34)
  tradelines: {
    deal: number;
    rows: { vendor: string; type: "net_terms" | "fleet"; approvedOn: string; limitCents: number; terms: string; bureau: "dnb" | "experian"; seenOn: string; source: string }[];
  };
};

// ---- Task F1-8 (funding spec §23's F1-8 row): the funding desk's sample records. Every name, amount and date is sample data.

// One month of a bank statement as the reader saves it (a statement_periods row, never a model call): the money in cents
export type DemoStatementMonth = {
  month: string; // YYYY-MM
  beginningCents: number;
  endingCents: number;
  depositsCents: number;
  withdrawalsCents: number;
  nonSalesCents: number;
  averageBalanceCents: number;
  lowestCents: number;
  nsfDates: string[];
};
// Three months of statements read on a deal (the 3 months before the client's month, so they hold the statements item, C465), with one
// flag for a person to look at; `confirmed`: the six numbers are confirmed as the statements give them
export type DemoStatements = { deal: number; months: DemoStatementMonth[]; flag: { month: number; kind: FlagKind; page: number; detail: string }; confirmed: boolean };
// A lender's offer with the figures as the lender states them (F1-2b's numbers beside its words), published onto the client's link
export type DemoDeskOffer = {
  lender: string;
  product: string;
  offer: Omit<TablesInsert<"offers">, "client_id" | "opportunity_id" | "submission_id">;
};
// Someone who applied on the client's online application (/apply): step 1's answers, then the portal's steps 2 and 3 (null: not yet)
export type DemoApplicant = {
  first: string;
  last: string;
  email: string;
  phone: string;
  share: number;
  texts: boolean;
  step2: Record<string, unknown>;
  step3: Record<string, unknown> | null;
  home: Record<string, unknown> | null; // Task F2-C1: step 4's home address, before signing
  sign: boolean; // signs the application on the portal (its text kept, so View shows it)
};
export type DemoDesk = {
  broker: { legal_name: string; address: string; phone: string; email: string; privacy_policy_url: string }; // §9: every footer's lines
  slug: string; // the client's booking slug: its online application is /apply/<slug>
  applicants: DemoApplicant[];
  review: DemoStatements; // read, the six numbers waiting for a person (Review, and Funding HQ's card)
  lendersDeal: number; // the walk-through's file at Lenders: a term loan both active lenders fit, not sent yet
  stuck: number; // the walk-through's stuck file
  // the client's file at Offers: two published offers with the new figures, a lender's item asked, texts agreed
  portal: {
    deal: number;
    statements: DemoStatements;
    offers: DemoDeskOffer[];
    stip: { lender: string; title: string; itemKey: string; dueOn: string };
    textsAt: string; // the contact's texts consent: given on the form when the file was opened
    linkExpiresOn: string;
  };
  // files funded in earlier months through Mark funded, with what the lender paid and a clawback (Funding HQ's commissions by month)
  // each in order (fix round 1, I2): opened, the permission to share with the lender, the send, the lender's answer, the funding
  history: {
    deal: number;
    fundedOn: string;
    fundedAt: string; // Task F1-11 (C483): the close and the move to Funded, 11:00 on the funding day, never after now
    cents: number;
    agreedAt: string;
    sentAt: string;
    decidedAt: string;
    paid: { cents: number; on: string } | null;
    clawback: { cents: number; on: string; reason: string } | null;
  }[];
  stopSharing: number; // the deal whose contact stops sharing with lenders after funding (What you signed: "Stopped on")
};

/** A month of statements as its statement_periods row (StatementPeriod's columns): one account, the balances summed over its days. */
export function statementPeriod(m: DemoStatementMonth): StatementPeriod {
  const next = new Date(`${m.month}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const end = addDays(next.toISOString().slice(0, 10), -1); // the month's last day
  const days = Number(end.slice(8));
  return {
    account_last4: "4417",
    period_start: `${m.month}-01`,
    period_end: end,
    beginning_cents: m.beginningCents,
    beginning_page: 1,
    ending_cents: m.endingCents,
    ending_page: 1,
    deposits_cents: m.depositsCents,
    deposits_page: 1,
    withdrawals_cents: m.withdrawalsCents,
    withdrawals_page: 1,
    non_sales_cents: m.nonSalesCents,
    non_sales_pages: m.nonSalesCents > 0 ? [2] : [],
    balance_sum_cents: m.averageBalanceCents * days,
    balance_days: days,
    balance_pages: [2, 3],
    lowest_balance_cents: m.lowestCents,
    nsf_dates: m.nsfDates,
    nsf_pages: m.nsfDates.length > 0 ? [3] : [],
    negative_dates: [],
    negative_pages: [],
    positions: [],
    unread_pages: [],
  };
}

export type DemoClient = {
  key: string;
  name: string;
  packKey: string;
  packVersion: number; // the loaded pack's version (1)
  timezone: string;
  location: { name: string; address: string; phone: string };
  customBuild: CustomBuild | null;
  contacts: DemoContact[];
  deals: DemoDeal[];
  tasks: DemoTask[];
  notes: DemoNote[];
  consents: DemoConsent[];
  billing: DemoBilling | null;
  // The plan the client is on (plans Task 9), or "own": Trifecta's own account, every module and no fee. The clients on the funding and
  // credit-repair packs are own accounts (FR70), and so is the agency's own client, which an owner marks by hand (PL6, PL14); no pack alone
  // makes any other ai-agency client one. No client has an add-on or an AI tier of its own.
  plan: PlanKey | "own";
  aiUse: Partial<Record<UsageMetric, number>>; // what this month's meter already holds, as a share of the plan's cap (none for an own account)
  funding?: DemoFunding;
};

// ---------------------------------------------------------------- random numbers and time

type Rng = () => number;

// mulberry32: small, fast, and the same sequence for the same seed on every machine.
function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fail = (message: string): never => {
  throw new Error(message);
};
const int = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rng, items: readonly T[]): T => items[Math.floor(r() * items.length)] ?? fail("pick from an empty list");
const chance = (r: Rng, p: number) => r() < p;
function shuffle<T>(r: Rng, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
const subset = <T>(r: Rng, items: readonly T[], lo: number, hi: number): T[] => shuffle(r, items).slice(0, int(r, lo, hi));

const HOUR = 3_600_000;
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
// A time between a and b (milliseconds), `f` of the way from a to b, to the second and never outside [a, b].
const lerp = (a: number, b: number, f: number) => Math.min(b, Math.max(a, Math.round((a + (b - a) * f) / 1000) * 1000));

// A sample workflow run's timing, as the engine keeps it: a run starts within a minute of the event that starts it (the kick after an
// intake, or the 30-second cron tick), each step takes a moment, and a wait that ran out is taken up at the next tick.
const RUN_START_MS = 20_000;
const STEP_MS = 2_000;
const TICK_MS = 25_000;
// When a stage-checklist workflow's step added a deal's checklist: just after the deal entered its stage (its newest stage change, or
// when it was made in its pipeline's first stage), never after now.
const checklistMadeAt = (deal: Pick<DemoDeal, "moves" | "createdAt">, now: number) =>
  Math.min(now, Date.parse(deal.moves.at(-1)?.at ?? deal.createdAt) + RUN_START_MS + STEP_MS);

type Clock = {
  timeZone: string;
  now: number;
  today: string; // the client's local date
  weekStart: number;
  monthStart: number;
  dayEnd: number;
  ago: (days: number) => string; // the local date `days` days ago
  at: (date: string, time: string) => number; // a wall-clock time on a local date, in milliseconds
};

function clockFor(nowDate: Date, timeZone: string): Clock {
  const today = localDate(nowDate, timeZone);
  return {
    timeZone,
    now: nowDate.getTime(),
    today,
    weekStart: Date.parse(localPeriod("week", nowDate, timeZone).start),
    monthStart: Date.parse(localPeriod("month", nowDate, timeZone).start),
    dayEnd: Date.parse(localPeriod("day", nowDate, timeZone).end),
    ago: (days) => addDays(today, -days),
    at: (date, time) => Date.parse(wallClockToIso(`${date}T${time}`, timeZone) ?? fail(`No such time: ${date} ${time} in ${timeZone}`)),
  };
}

// The date with exactly `n` Monday-to-Friday days after it and up to `date` (the HQ "Onboarding slow" rule counts them the same way).
function businessDaysBefore(date: string, n: number): string {
  let cursor = date;
  for (let counted = 0; ; cursor = addDays(cursor, -1)) {
    const weekday = new Date(`${cursor}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) counted++;
    if (counted === n) return addDays(cursor, -1);
  }
}

// ---------------------------------------------------------------- names, phones, places (all made up)

const FIRST = [
  "Marcus", "Elena", "Dwayne", "Priya", "Tomas", "Hannah", "Gareth", "Imani", "Luis", "Sophie", "Kofi", "Margaret", "Andre", "Yuki", "Brooke",
  "Hector", "Naomi", "Carter", "Leila", "Owen", "Renata", "Dmitri", "Alicia", "Jerome", "Ingrid", "Paolo", "Tasha", "Nolan", "Mei", "Fiona",
  "Calvin", "Adaeze", "Rory", "Vanessa", "Isaac", "Louisa", "Terrence", "Anika", "Wesley", "Odessa", "Felix", "Marisol", "Grant", "Esther",
  "Cyrus", "Daphne", "Raul", "Beatrix", "Malcolm", "Joanna", "Stefan", "Noor", "Everett", "Colette", "Anton", "Bianca", "Dashiell", "Mireille",
];
const LAST = [
  "Okafor", "Lindqvist", "Brandt", "Castellano", "Nakamura", "Whitfield", "Abernathy", "Delgado", "Fontaine", "Gallagher", "Haddad", "Ivanov",
  "Jankowski", "Kowalczyk", "Larkin", "Montague", "Navarro", "Oyelaran", "Pemberton", "Quintero", "Rasmussen", "Sandoval", "Thackeray",
  "Underhill", "Vasquez", "Winslow", "Yamamoto", "Zielinski", "Ashworth", "Bellamy", "Cardenas", "Donnelly", "Eriksen", "Farrow", "Gutierrez",
  "Hollander", "Iverson", "Jessup", "Kimura", "Lovett", "Marchetti", "Nwosu", "Ostrander", "Prescott", "Rinaldi", "Sutherland", "Tran", "Ulrich",
  "Verhoeven", "Wexler", "Yoder", "Zamora", "Ballard", "Crenshaw", "Dunleavy", "Espinoza", "Fairbanks", "Gillespie", "Halloran",
];
const STREETS = [
  "Alder Lane", "Birch Court", "Cedar Ridge Road", "Maple Hollow Drive", "Willow Bend", "Prairie View Road", "Juniper Street", "Elm Park Avenue",
  "Sycamore Way", "Harbor Light Drive", "Orchard Row", "Stonegate Circle",
];
const address = (r: Rng) => `${int(r, 100, 9800)} ${pick(r, STREETS)}`;

// 555-0100 to 555-0199 under a real area code: +1 AAA 555 01xx.
const phoneIn = (r: Rng, area: string) => `+1${area}5550${int(r, 100, 199)}`;
const slug = (text: string) => text.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");

// ---------------------------------------------------------------- what each pack's clients look like

type Ctx = { r: Rng; clock: Clock };
type DealInfo = { pipeline: string; stage: string; status: "open" | "won" | "lost"; label: string; dollars: number };

type Flavor = {
  sources: string[]; // lead sources (the packs hold no list of their own); repeated entries weigh more
  repeatTags: string[]; // tags an older contact may carry
  leadTag: string; // tag of a contact that came in this week
  sourceTags?: Record<string, string[]>;
  stageTags: Record<string, string>; // "pipeline/stage" -> tag the deal's contact gets
  notes: string[];
  tasks: string[];
  contactCustom: (c: Ctx) => Record<string, unknown>;
  dealCustom: (c: Ctx, d: DealInfo) => Record<string, unknown>;
};

const CARRIERS = ["Prairie State Mutual", "Great Plains Casualty", "Front Range Insurance", "Mesa Mutual", "Other"]; // made-up insurers
const reached = (stage: string, ...from: string[]) => from.includes(stage);

const FLAVORS: Record<string, Flavor> = {
  hvac: {
    sources: ["Google Ads", "Google Ads", "Google Business Profile", "Google Business Profile", "Referral", "Referral", "Website form", "Yelp", "Facebook", "Repeat customer"],
    repeatTags: ["repeat_customer", "referral", "maintenance_member", "review_requested", "reviewed", "replacement_candidate"],
    leadTag: "new_lead",
    stageTags: { "sales/estimate_presented": "estimate_sent", "sales/options_presented": "estimate_sent", "sales/financing_pending": "financing_applicant", "memberships/enrolled": "maintenance_member" },
    notes: [
      "Left a voicemail about the estimate. Try again after 4 pm.",
      "Prefers a text before the technician arrives. Dog in the backyard.",
      "Unit is about 14 years old and short-cycling. A replacement quote is likely.",
      "Asked about the maintenance plan. Send the one-page comparison.",
      "Spouse makes the decision. Booked a call for Thursday evening.",
      "Financing link sent. Wants to see the monthly payment before deciding.",
      "Happy with the tune-up. Ask for a Google review next week.",
    ],
    tasks: ["Call back about the replacement estimate", "Confirm the diagnostic window", "Send the financing link", "Follow up on the options presented", "Offer the maintenance plan", "Ask for a Google review", "Check the equipment warranty date"],
    contactCustom: ({ r, clock }) => ({
      property_type: pick(r, ["Single-family", "Single-family", "Single-family", "Townhome", "Condo", "Multi-family"]),
      owner_or_renter: pick(r, ["Owner", "Owner", "Owner", "Renter"]),
      ...(chance(r, 0.7) && {
        equipment_type: subset(r, ["AC", "Furnace", "Heat pump", "Boiler", "Mini-split"], 1, 2),
        equipment_brand: pick(r, ["Carrier", "Trane", "Lennox", "Goodman", "Rheem", "Other"]),
        equipment_install_year: int(r, 2006, 2022),
        fuel_type: pick(r, ["Gas", "Gas", "Electric", "Propane"]),
        home_sq_ft: int(r, 900, 3400),
      }),
      ...(chance(r, 0.4) && { last_service_date: clock.ago(int(r, 20, 400)) }),
    }),
    dealCustom: ({ r, clock }, d) => ({
      service_address: address(r),
      emergency: d.stage === "new_lead" && chance(r, 0.4),
      ...(["sales", "unsold_estimates", "financing"].includes(d.pipeline) && !reached(d.stage, "new_lead", "diagnostic_booked", "diagnostic_complete") && {
        estimate_sent_date: clock.ago(int(r, 1, 14)),
        financing_status: d.stage === "financing_pending" ? "Applied" : pick(r, ["Not offered", "Not offered", "Approved"]),
      }),
      ...(d.status === "lost" && { lost_reason: pick(r, ["Price", "Went with competitor", "Timing"]) }),
    }),
  },

  plumbing: {
    sources: ["Google Local Services", "Google Local Services", "Google Business Profile", "Google Business Profile", "Referral", "Referral", "Website form", "Facebook", "Repeat customer", "Truck signage"],
    repeatTags: ["repeat_customer", "referral", "maintenance_member", "review_requested", "reviewed", "water_heater_candidate"],
    leadTag: "new_lead",
    stageTags: { "sales/new_call": "emergency_call", "large_ticket/estimate_requested": "large_ticket_estimate", "large_ticket/options_presented": "large_ticket_estimate", "memberships/enrolled": "maintenance_member" },
    notes: [
      "Shut-off is in the basement, north wall. Told the plumber to bring a pipe cutter.",
      "Slow drain in the kitchen again. Last cleared eight months ago.",
      "Water heater is 11 years old, tank type. Offered tankless options.",
      "Landlord approved the repair by email. The bill goes to the property manager.",
      "Camera inspection shows roots at the sewer lateral. Quote to follow.",
      "Wants a written estimate before the repipe is scheduled.",
      "Asked about the annual inspection plan after the last visit.",
    ],
    tasks: ["Call back about the water heater estimate", "Confirm the arrival window", "Send the camera inspection photos", "Follow up on the repipe options", "Offer the annual inspection plan", "Ask for a Google review", "Schedule the permit inspection"],
    contactCustom: ({ r, clock }) => ({
      property_type: pick(r, ["Single-family", "Single-family", "Townhome", "Condo", "Multi-family"]),
      owner_or_renter: pick(r, ["Owner", "Owner", "Owner", "Renter"]),
      ...(chance(r, 0.7) && {
        water_heater_type: pick(r, ["Tank", "Tank", "Tankless", "Hybrid"]),
        water_heater_install_year: int(r, 2008, 2023),
        pipe_material: pick(r, ["Copper", "PEX", "Galvanized", "Cast iron"]),
        sewer_type: pick(r, ["Municipal", "Municipal", "Septic"]),
        shut_off_location: pick(r, ["Basement, north wall", "Utility closet", "Garage, left of the water heater", "Crawl space entrance"]),
      }),
      ...(chance(r, 0.4) && { last_service_date: clock.ago(int(r, 20, 400)) }),
    }),
    dealCustom: ({ r, clock }, d) => ({
      service_address: address(r),
      ...(d.pipeline === "sales" && { emergency_type: pick(r, ["Leak", "Clog", "No hot water", "Sewer backup"]) }),
      ...(d.pipeline === "large_ticket" && {
        estimate_sent_date: clock.ago(int(r, 1, 14)),
        camera_inspection_done: !reached(d.stage, "estimate_requested"),
        financing_status: d.stage === "financing" ? "Applied" : "Not offered",
      }),
      ...(d.status === "lost" && { lost_reason: pick(r, ["Price", "Went with competitor", "No response"]) }),
    }),
  },

  roofing: {
    sources: ["Storm canvassing", "Storm canvassing", "Google Ads", "Google Business Profile", "Referral", "Referral", "Website form", "Facebook", "Adjuster referral", "Yard sign"],
    repeatTags: ["repeat_customer", "referral", "review_requested", "reviewed", "warranty_registered", "referral_given"],
    leadTag: "new_lead",
    sourceTags: { "Storm canvassing": ["storm_lead"] },
    stageTags: {
      "sales/proposal_sent": "estimate_sent",
      "insurance_claim/storm_lead": "storm_lead",
      "insurance_claim/claim_filed": "insurance_claim",
      "insurance_claim/supplement_submitted": "insurance_claim",
      "insurance_supplements/supplement_needed": "supplement_in_progress",
      "insurance_supplements/adjuster_reviewing": "supplement_in_progress",
      "insurance_supplements/approved": "supplement_approved",
      "sales/signed": "retail_job",
    },
    notes: [
      "Hail on the west slope, about 30 squares. Photos are in the shared folder.",
      "Adjuster meeting is booked. Remind the homeowner the day before.",
      "Carrier sent the scope. The ridge vent and drip edge are missing, so they go in the supplement.",
      "Homeowner asked about shingle colors. Sample board dropped off Tuesday.",
      "Waiting on the deductible check before ordering material.",
      "Roof is 19 years old. Retail job, not a claim. Quote sent.",
      "A neighbor referred them after the March job. Mention the referral thank-you.",
    ],
    tasks: ["Confirm the adjuster meeting", "Send the claim authorization form", "Upload inspection photos and measurements", "Follow up on the proposal", "Check the supplement status with the carrier", "Schedule the production walk-through", "Ask for a review after install"],
    contactCustom: ({ r }) => ({
      property_type: pick(r, ["Single-family", "Single-family", "Single-family", "Townhome", "Commercial"]),
      owner_or_renter: "Owner",
      ...(chance(r, 0.5) && { carrier: pick(r, CARRIERS) }),
    }),
    dealCustom: ({ r, clock }, d) => {
      const claim = d.pipeline === "insurance_claim" || d.pipeline === "insurance_supplements";
      return {
        service_address: address(r),
        job_type: claim ? "Insurance" : d.pipeline === "sales" ? "Retail" : pick(r, ["Retail", "Insurance"]),
        roof_type: pick(r, ["Architectural shingle", "Architectural shingle", "Asphalt 3-tab", "Metal", "Tile"]),
        squares: int(r, 18, 46),
        ...(claim && {
          damage_type: subset(r, ["Hail", "Wind", "Leak"], 1, 2),
          date_of_loss: clock.ago(int(r, 20, 120)),
          insurance_carrier: pick(r, CARRIERS.slice(0, 4)),
          claim_number: `PS-${int(r, 100000, 999999)}`,
          deductible_amount: pick(r, [1000, 1500, 2500]),
          ...(!reached(d.stage, "storm_lead", "free_inspection", "damage_found") && { adjuster_contact: "Pat Rivera, pat.rivera@example.com", adjuster_meeting_date: clock.ago(int(r, -5, 20)) }),
          ...(reached(d.stage, "supplement_submitted", "contract_signed") && { supplement_amount: int(r, 12, 55) * 100 }),
        }),
        ...(d.pipeline === "insurance_supplements" && {
          supplement_claim_number: `SUP-${int(r, 10000, 99999)}`,
          ...(d.status === "won" && { approved_supplement_amount: Math.round(d.dollars * (0.8 + r() * 0.2)) }),
        }),
        ...(d.pipeline === "sales" && !reached(d.stage, "new_lead", "inspection_booked") && { estimate_sent_date: clock.ago(int(r, 1, 14)) }),
        ...(d.status === "lost" && { lost_reason: pick(r, ["Price", "Went with competitor", "No response"]) }),
      };
    },
  },

  "law-firm": {
    sources: ["Google Business Profile", "Google Business Profile", "Website form", "Website form", "Attorney referral", "Past client", "Past client", "Facebook", "Bar association directory"],
    repeatTags: ["prospective_client", "qualified", "long_term_nurture", "review_requested", "referral_partner"],
    leadTag: "new_lead",
    stageTags: {
      "intake/intake_screening": "prospective_client",
      "intake/conflict_check": "conflict_pending",
      "intake/consult_scheduled": "qualified",
      "intake/engagement_sent": "qualified",
      "intake/lost": "declined_referred_out",
      "nurture/nurturing": "long_term_nurture",
      "past_client/review_requested": "review_requested",
      "past_client/referral_received": "past_client",
      "referral_partner/active_referrer": "referral_partner",
    },
    notes: [
      "Intake call done. Possible conflict with a prior matter; sent to the attorney for review.",
      "Prefers email only. Do not leave voicemails.",
      "Consultation went well. Fee agreement sent; wants a few days to decide.",
      "Statute of limitations date entered. The attorney asked for a reminder 90 days out.",
      "Referred by a past client. Send the thank-you note after the consult.",
      "Not ready to retain yet. Moved to long-term nurture; check back in 60 days.",
      "Documents received. Waiting on the signed engagement letter.",
    ],
    tasks: ["Run the conflict check", "Send the fee agreement", "Confirm the consultation time", "Collect the intake documents", "Follow up on the engagement letter", "Ask for a review", "Check the statute of limitations date"],
    contactCustom: ({ r }) => {
      const qualified = chance(r, 0.8);
      return {
        qualified,
        communication_preference: subset(r, ["Phone", "Text", "Email"], 1, 2),
        disclaimer_acknowledged: chance(r, 0.9),
        ...(!qualified && { disqualification_reason: pick(r, ["Not a fit", "Outside service area", "Not ready"]) }),
      };
    },
    dealCustom: ({ r, clock }, d) => {
      const area = pick(r, ["Personal injury", "Family", "Family", "Estate planning", "Estate planning", "Immigration"]);
      const cases: Record<string, string[]> = {
        "Personal injury": ["Rear-end collision", "Slip and fall", "Dog bite"],
        Family: ["Uncontested divorce", "Custody modification", "Prenuptial agreement"],
        "Estate planning": ["Will and trust package", "Power of attorney", "Probate"],
        Immigration: ["Family petition", "Work visa renewal"],
      };
      const incident = clock.ago(int(r, 30, 150));
      return {
        practice_area: area,
        case_type: pick(r, cases[area] ?? ["Consultation"]),
        jurisdiction: "New York State",
        fee_type: area === "Personal injury" ? "Contingency" : pick(r, ["Flat fee", "Flat fee", "Hourly", "Hybrid"]),
        conflict_status: reached(d.stage, "new_inquiry", "contact_attempted", "contacted") ? "Not started" : d.stage === "conflict_check" ? "Pending" : "Cleared",
        ...(area === "Personal injury" && { incident_date: incident, statute_of_limitations_date: addDays(incident, 365 * 3) }),
        ...(reached(d.stage, "consult_scheduled") && { consult_date: addDays(clock.today, int(r, 1, 6)) }),
        ...(reached(d.stage, "consult_held", "engagement_sent", "engagement_signed") && { consult_date: clock.ago(int(r, 2, 20)) }),
        ...(reached(d.stage, "engagement_sent", "engagement_signed") && { retainer_amount: d.dollars }),
        ...(d.pipeline === "intake" && d.status === "lost" && { lost_reason: pick(r, ["Not ready", "Chose another provider", "Price"]) }),
        ...(d.pipeline === "referral_partner" && { referral_partner: "Referral partner (sample)" }),
      };
    },
  },

  "ai-agency": {
    sources: ["Cold email", "Cold email", "Referral", "Referral", "Website form", "LinkedIn", "Webinar", "Partner", "Cold call"],
    repeatTags: ["lead", "referral", "inbound"],
    leadTag: "lead",
    sourceTags: {
      "Cold email": ["cold_email", "outbound_prospect"],
      "Cold call": ["cold_call", "outbound_prospect"],
      Referral: ["referral"],
      "Website form": ["inbound"],
      Webinar: ["webinar_attendee"],
      Partner: ["partner"],
    },
    stageTags: { "delivery/paid": "client", "delivery/live": "client", "renewals/upcoming": "client", "sales/contacted": "prospect", "sales/proposal_sent": "prospect", "sales/contract_out": "prospect" },
    notes: [
      "Demo went well. Wants last month's missed-call numbers before the proposal.",
      "Owner answers the phones himself after 5 pm. The gap is evenings and weekends.",
      "Asked how the AI handles emergencies. Walked through the gas-smell rule.",
      "Waiting on the A2P brand registration. Texting stays off until it is approved.",
      "Intake form returned. Business hours and service area confirmed.",
      "A competitor quoted a cheaper voice-only plan. Send the booking comparison.",
      "Renewal conversation is due; send the results summary first.",
    ],
    tasks: ["Send the business breakdown", "Book the proposal call", "Chase the e-signature", "Check the A2P registration status", "Walk the client through the soft launch checklist", "Send the monthly results summary", "Follow up on the intake form"],
    contactCustom: ({ r }) => ({
      buying_role: pick(r, ["Economic buyer", "Economic buyer", "Champion", "User"]),
      time_zone: pick(r, ["America/Chicago", "America/New_York", "America/Denver", "America/Los_Angeles"]),
      referral_source: pick(r, ["Industry peer", "Existing client", "Supplier rep", "Local association"]),
      lead_source_detail: pick(r, ["Opened the first email twice", "Replied to the second touch", "Asked for a demo on the webinar chat"]),
    }),
    dealCustom: ({ r, clock }, d) => {
      if (d.pipeline === "support") return {};
      // The plan whose first year or renewal this value is (6,461 or 5,964; 13,461 or 11,964; 30,561): its setup fee and monthly price, in dollars.
      const plan: PlanKey = d.dollars < 10_000 ? "starter" : d.dollars > 20_000 ? "complete" : "growth";
      const tier = [priced(plan).setup / 100, priced(plan).monthly / 100];
      const industry = /Roof/.test(d.label) ? "Roofing" : /Plumb|Drain/.test(d.label) ? "Plumbing" : /Law|Injury/.test(d.label) ? "Law firm" : "HVAC";
      const sold = d.pipeline !== "sales" || d.status === "won";
      return {
        industry,
        locations: int(r, 1, 3),
        monthly_inbound_calls: int(r, 220, 900),
        average_job_value: { HVAC: 350, Plumbing: 341, Roofing: 9605, "Law firm": 4000 }[industry],
        pricing_model: "Setup fee + retainer",
        setup_fee: tier[0],
        monthly_fee: tier[1],
        term_months: 12,
        ...(reached(d.stage, "demo_done", "discovery_held") && { call_outcome: pick(r, ["Interested", "Needs follow-up"]) }),
        ...(reached(d.stage, "proposal_sent", "contract_out") && {
          proposal_status: d.stage === "contract_out" ? "Viewed" : "Sent",
          proposal_url: `https://example.com/proposals/${slug(d.label)}`,
        }),
        ...(sold && {
          proposal_status: "Accepted",
          contract_signed_date: clock.ago(int(r, 3, 60)),
          monthly_recurring_revenue: tier[1],
          deposit_paid: true,
          a2p_status: d.stage === "live" || d.stage === "soft_launch" ? "Approved" : pick(r, ["Not started", "Submitted"]),
        }),
        ...(d.pipeline === "delivery" && { health: d.stage === "stalled" ? "At risk" : pick(r, ["Healthy", "Healthy", "Watch"]) }),
        ...(d.stage === "live" && { go_live_date: clock.ago(int(r, 20, 190)) }),
        ...(d.stage === "soft_launch" && { go_live_date: addDays(clock.today, int(r, 2, 9)) }),
        ...(d.pipeline === "renewals" && { renewal_date: addDays(clock.today, d.stage === "upcoming" ? 20 : 45) }),
        ...(d.status === "lost" && { lost_reason: pick(r, ["Price", "Timing", "No budget"]) }),
      };
    },
  },

  // Funding demo (Funding Task 35). Copy a client may read passes the claims check (no promise, no tool name): the unit test reads it all.
  funding: {
    sources: ["Referral", "Referral", "Accountant referral", "Accountant referral", "Website form", "Website form", "Google Business Profile", "Past client", "LinkedIn", "Bank referral"],
    repeatTags: ["prospect", "client", "past_client", "renewal"],
    leadTag: "lead",
    stageTags: { "business_funding/closing": "client", "business_credit/fundable": "client" },
    notes: [
      "Sent the document link. Asked for three months of business bank statements, all pages.",
      "Prefers email. The bookkeeper sends the statements.",
      "Walked through the fee terms before the link went out.",
      "Two existing positions in the statements, so the lender list is shorter.",
      "Asked how long it takes. Told them each lender sets its own timeline.",
      "Deposits are steady; the lowest month was January.",
      "Waiting on the signed application before matching.",
    ],
    tasks: ["Send the document link", "Review the bank statements", "Check existing positions in the statements", "Confirm the state of the business", "Follow up on the missing statements", "Call the client about the offer", "Ask for the year-to-date P&L"],
    contactCustom: ({ r }) => ({
      purpose_of_funds: pick(r, ["Business", "Business", "Business", "Personal"]),
      referral_source: pick(r, ["Existing client", "Accountant", "Bank branch", "Industry peer"]),
      lead_source_detail: pick(r, ["Asked about working capital", "Filled in the website form", "Called after a referral", "Asked about building business credit"]),
    }),
    // SAMPLE figures, all fictional: amounts requested are the deal values; revenue, deposits and income are picked in round thousands.
    dealCustom: ({ r, clock }, d) => {
      const state = pick(r, ["NY", "NJ", "PA", "GA", "FL", "NC"]);
      const credit = pick(r, ["600-649", "650-699", "700-749", "750 and up"]);
      if (d.pipeline === "personal_funding") {
        return {
          product: /consolidation/i.test(d.label) ? "Consolidation loan" : "Personal loan",
          amount_requested: d.dollars,
          use_of_funds: d.label,
          state,
          annual_income_stated: int(r, 55, 140) * 1000,
          monthly_debt_stated: int(r, 6, 30) * 100,
          credit_range_stated: credit,
        };
      }
      if (d.pipeline === "business_credit") {
        return {
          entity_type: pick(r, ["LLC", "Corporation"]),
          state,
          months_in_business: int(r, 3, 36),
          ...(reached(d.stage, "reporting_verified", "tier_2", "fundable") && { dnb_found: true, dnb_report_on: clock.ago(int(r, 5, 25)) }),
        };
      }
      return {
        product: pick(r, ["Term loan", "Term loan", "Line of credit", "Equipment", "Merchant cash advance"]),
        amount_requested: d.dollars,
        use_of_funds: d.label,
        entity_type: pick(r, ["LLC", "LLC", "Corporation", "S corporation"]),
        state,
        industry: pick(r, ["Restaurant", "Auto repair", "Landscaping", "Dental practice", "Retail", "Trucking"]),
        months_in_business: int(r, 8, 120),
        monthly_revenue_stated: int(r, 15, 90) * 1000,
        credit_range_stated: credit,
        ...(!reached(d.stage, "new_application", "pre_qualified", "docs_needed") && {
          avg_monthly_deposits: int(r, 14, 80) * 1000,
          lowest_monthly_deposits: int(r, 8, 14) * 1000,
          nsfs_90d: int(r, 0, 2),
          positions: int(r, 0, 1),
        }),
      };
    },
  },
};

// ---------------------------------------------------------------- the clients

// pipeline, stage, value in dollars, label, and optionally `who` (deals with the same `who` share one contact), `lastMonth` (a won deal
// closed before this month), `stuckDays` (an open deal that entered its stage at noon that many days ago), `custom` (fields that replace
// the flavor's) and `checklist` (the pack's stage-checklist workflow added this deal's checklist when it entered its stage: demoWorkflows).
// Every value is SAMPLE data, picked near the pack's own ROI inputs (average ticket, replacement system, plan price).
type Row = readonly [
  pipeline: string,
  stage: string,
  dollars: number,
  label: string,
  opts?: { who?: string; lastMonth?: boolean; stuckDays?: number; custom?: Record<string, unknown>; checklist?: true; funded?: DeskFunded; mine?: true },
];

type Spec = {
  key: string;
  name: string;
  pack: keyof typeof FLAVORS;
  timeZone: string;
  office: { name: string; address: string; area: string };
  areas: string[]; // area codes of the contacts' phones
  counts: { fresh: number; recent: number; old: number; imported: number }; // imported: how many of the old contacts came in by import
  maxOverdue: number; // the oldest overdue task is this many days overdue (HQ flags "Overdue work" above 3)
  deals: Row[];
  customBuild?: CustomBuild;
  plan: PlanKey | "own";
  aiShare?: number; // this month's AI messages already counted, as a share of the plan's AI tier cap
  billing: (today: string) => DemoBilling | null;
  mainPipeline?: string; // whose first two open stages take this week's new leads; the pack's first pipeline when not set
  openWithinDays?: number; // open deals were made at most this many days ago (default 30), stuck ones aside
  funding?: (clock: Clock, deals: DemoDeal[]) => DemoFunding;
  // leads that came in through the client's lead webhook, this many hours ago, with an email address or with only a phone number: each
  // starts a Speed to lead sample run (demoWorkflows)
  webLeads?: { hoursAgo: number; email: boolean }[];
};

// SAMPLE fees, not real contracts: what the plan costs in the offer the demo agency saves (DEFAULT_OFFER, the FR72 launch prices: Starter
// $497 + $497, Growth $997 + $1,497, Complete $2,297 + $2,997), as the fee that follows a plan is.
const priced = (plan: PlanKey) => ({
  monthly: DEFAULT_OFFER.plans[plan].monthly_cents ?? fail(`No monthly price for ${plan}`),
  setup: DEFAULT_OFFER.plans[plan].setup_cents ?? fail(`No setup fee for ${plan}`),
}); // in cents
// Trifecta (Demo)'s own pipeline values, in dollars, from the same prices: a deal is worth the plan's first year (the setup fee plus 12 months
// of the monthly price), a renewal 12 months. So the demo never shows two prices for one plan.
const firstYear = (plan: PlanKey) => (priced(plan).setup + 12 * priced(plan).monthly) / 100;
const renewalYear = (plan: PlanKey) => (12 * priced(plan).monthly) / 100;
const STARTER = firstYear("starter");
const GROWTH = firstYear("growth");
const COMPLETE = firstYear("complete");
const billing = (tier: PlanKey, status: DemoBilling["status"], startedOn: string, wentLiveOn: string | null, termEndsOn: string, notes: string | null = null): DemoBilling => ({
  monthlyFeeCents: priced(tier).monthly,
  setupFeeCents: priced(tier).setup,
  termMonths: 12,
  startedOn,
  wentLiveOn,
  termEndsOn,
  status,
  notes,
});

// What this client has that its pack does not: a pipeline for insurance supplements, three fields and two tags. (The roofing pack
// already has claim_number, insurance_carrier and supplement_amount on a deal, so these use their own keys.)
const SUPPLEMENTS: CustomBuild = {
  pipelines: [
    {
      key: "insurance_supplements",
      name: "Insurance supplements",
      stages: [
        { key: "supplement_needed", name: "Supplement needed", kind: "open" },
        { key: "photos_sent", name: "Photos and measurements sent", kind: "open" },
        { key: "adjuster_reviewing", name: "Adjuster reviewing", kind: "open" },
        { key: "approved", name: "Approved", kind: "won" },
        { key: "denied", name: "Denied", kind: "lost" },
      ],
    },
  ],
  fields: [
    { object: "opportunity", key: "supplement_claim_number", label: "Supplement claim number", type: "text" },
    { object: "contact", key: "carrier", label: "Carrier", type: "dropdown", options: CARRIERS },
    { object: "opportunity", key: "approved_supplement_amount", label: "Approved supplement amount", type: "money" },
  ],
  tags: ["supplement_in_progress", "supplement_approved"],
};

// ---------------------------------------------------------------- the funding demo (Funding Task 35, funding only: ruling FR55)

/** The source of every demo lender criterion (Task 21's lenders e2e uses the same words). */
export const DEMO_SOURCE = "Demo data, not a real lender";

// The funded deal's facts, which Example Capital's term loan criteria fit (SAMPLE, fictional).
const FUNDED_DEAL = {
  product: "Term loan",
  amount_requested: 50000,
  use_of_funds: "Expansion term loan",
  entity_type: "LLC",
  state: "NY",
  industry: "Bakery",
  months_in_business: 48,
  monthly_revenue_stated: 60000,
  credit_range_stated: "700-749",
  avg_monthly_deposits: 58000,
  lowest_monthly_deposits: 41000,
  nsfs_90d: 0,
  positions: 0,
};

// The five texts the funded deal's link asks the client to agree to, published by the demo owner. Marked as demo text: none of them was
// reviewed by counsel (the authorization texts page says so too: no "counsel reviewed on" date).
const DEMO_TEXTS: DemoFunding["texts"] = {
  e_records: { title: "Electronic records (demo text)", body: "I agree to get the records of my file electronically." },
  data_sharing: { title: "Sharing your file with lenders (demo text)", body: "I agree that my application and bank statements may be shared with the lenders named here." },
  credit_pull: { title: "Credit check (demo text)", body: "I agree that the lenders named here may check my credit in the way named here." },
  application: { title: "Your application (demo text)", body: "I agree that my application for the product named here may be sent to the lenders named here." },
  fee_terms: { title: "Fee terms (demo text)", body: "I agree to the fee terms I was given before this page." },
};

function fundingPlan(clock: Clock, deals: DemoDeal[]): DemoFunding {
  const deal = (label: string) => {
    const i = deals.findIndex((d) => d.name.startsWith(`${label}: `));
    return i >= 0 ? i : fail(`funding: no deal ${label}`);
  };
  const asOf = clock.ago(2);
  return {
    verifiedOn: clock.ago(14),
    // Three fictional lenders (SAMPLE criteria and terms). Example Capital takes the funded deal; Sample Funding bans double funding;
    // Placeholder Bank is paused, so matching leaves it out (FR40).
    lenders: [
      {
        name: "Example Capital (Demo)",
        class: "term",
        status: "active",
        channel: "portal",
        portalUrl: "https://portal.example.com",
        bansDoubleFunding: false,
        turnTimeHours: 24,
        criteria: [
          {
            product: "Term loan",
            values: { min_months: 24, min_score: 640, min_monthly_revenue_cents: 2_500_000, max_amount_cents: 25_000_000, pull_type: "soft", required_documents: ["bank_statement"] },
          },
        ],
        // the extra-fee and clawback terms are not stated: a fee line is made (not stated does not bar it) and the clawback reads "not stated"
        // Task F1-8: a renewal check 180 days after funding, so the file funded 190 days ago is due for one on Funding HQ; signed before it
        agreement: {
          signedOn: clock.ago(400),
          signedFile: true,
          terms: { notice_days: 30, term_months: 24, renewal_check_days: RENEWAL_CHECK_DAYS },
          commission: { product: "Term loan", rate_bp: 300, basis: "funded_amount", payout_days: 30 },
        },
      },
      {
        name: "Sample Funding (Demo)",
        class: "mca",
        status: "active",
        channel: null,
        portalUrl: null,
        bansDoubleFunding: true,
        turnTimeHours: null,
        criteria: [
          { product: "Merchant cash advance", values: { min_months: 6, min_avg_deposits_cents: 1_500_000, max_positions: 1, pull_type: "soft" } },
          // Task F1-8 fix round 1 (M1): short term loans too, so the walk-through's term loan files fit both active lenders
          { product: "Term loan", values: { min_months: 12, min_monthly_revenue_cents: 2_000_000, max_amount_cents: 15_000_000, pull_type: "soft" } },
        ],
        agreement: { signedOn: clock.ago(60), signedFile: true, terms: { auto_renew: true, clawback_days: 90 }, commission: null },
      },
      // Task C581 (funding F-2 spec §16): a third lender you work with, so the walk-through's new term loan file goes to three in one press
      {
        name: "Fictional Lending (Demo)",
        class: "term",
        status: "active",
        channel: null,
        portalUrl: null,
        bansDoubleFunding: false,
        turnTimeHours: 48,
        criteria: [
          { product: "Term loan", values: { min_months: 12, min_monthly_revenue_cents: 1_500_000, max_amount_cents: 20_000_000, pull_type: "soft", required_documents: ["bank_statement"] } },
        ],
        agreement: {
          signedOn: clock.ago(200),
          signedFile: true,
          terms: { notice_days: 30, term_months: 12 },
          commission: { product: "Term loan", rate_bp: 250, basis: "funded_amount", payout_days: 30 },
        },
      },
      {
        name: "Placeholder Bank (Demo)",
        class: "bank_sba",
        status: "paused",
        channel: null,
        portalUrl: null,
        bansDoubleFunding: false,
        turnTimeHours: null,
        criteria: [{ product: "Line of credit", values: { min_months: 24, min_score: 680, min_annual_revenue_cents: 25_000_000, pull_type: "hard" } }],
        agreement: { signedOn: clock.ago(300), signedFile: false, terms: {}, commission: null },
      },
    ],
    texts: DEMO_TEXTS,
    funded: {
      deal: deal("Expansion term loan"),
      lender: "Example Capital (Demo)",
      product: "Term loan",
      fundedCents: 5_000_000,
      netDisbursedCents: 5_000_000, // the fee line's base: the agreed 10% of it is the $5,000 fee
      fee: { fee_bp: 1000, fee_basis: "net_disbursed" },
      documents: [{ title: "Business bank statements, last 3 months", class: "bank_statement" }],
      // the lender's offer as staff record it (SAMPLE figures)
      offer: {
        amount_cents: 5_000_000,
        net_disbursed_cents: 5_000_000,
        total_repayment_cents: 6_150_000,
        term_months: 18,
        payment_cents: 341_667,
        payment_frequency: "Monthly",
        rate_text: "Total cost of 23% over 18 months, as the lender states it (demo figure)",
        personal_guarantee: true,
        expires_on: addDays(clock.today, 14),
        basis_amount_cents: 5_000_000,
      },
    },
    readiness: [
      {
        contact: deals[deal("Debt consolidation")]!.contact,
        inputs: {
          personal: {
            total_utilization: { value: 0.24, as_of: asOf },
            max_card_utilization: { value: 0.41, as_of: asOf },
            open_negative_items: { value: 0, as_of: asOf },
            report_reviewed_on: { value: asOf, as_of: asOf },
            open_errors: { value: 1, as_of: asOf },
            hard_inquiries_12m: { value: 2, as_of: asOf },
            recent_accounts: { value: 1, as_of: asOf },
          },
        },
      },
      {
        contact: deals[deal("Tier 2 accounts")]!.contact,
        inputs: {
          business: {
            entity: { value: true, as_of: asOf },
            ein: { value: true, as_of: asOf },
            bank_account: { value: true, as_of: asOf },
            address_phone_consistent: { value: true, as_of: asOf },
            duns_issued: { value: true, as_of: asOf },
            payments_past_terms: { value: 0, as_of: asOf },
            years_in_business: { value: 2, as_of: asOf },
          },
        },
      },
    ],
    tradelines: {
      deal: deal("Tier 2 accounts"),
      rows: [
        {
          vendor: "Sample Office Supply (Demo)", type: "net_terms", approvedOn: clock.ago(80), limitCents: 150_000, terms: "Net 30", bureau: "dnb", seenOn: clock.ago(21),
          source: "Demo data: a sample D&B business report",
        },
        {
          vendor: "Example Fleet Fuel (Demo)", type: "fleet", approvedOn: clock.ago(75), limitCents: 250_000, terms: "Net 15", bureau: "experian", seenOn: clock.ago(19),
          source: "Demo data: a sample Experian business report",
        },
      ],
    },
    desk: deskPlan(clock, deal, deals),
  };
}

// ---------------------------------------------------------------- the funding desk (Task F1-8)

const RENEWAL_CHECK_DAYS = 180; // Example Capital's agreement: a renewal check 180 days after funding (SAMPLE)
/** The demo owner's name (the specialist card names the deal's owner). Made up. */
export const DEMO_OWNER_NAME = "Morgan Avery";
// The files funded before today, each through Example Capital's term loan rule (3% of the amount, paid 30 days after funding): the days
// back it is funded, the amount, and what came of the commission (SAMPLE). Fix round 1 (EN756, I1): Funding HQ's commissions table shows
// this year only, so the files it shows are funded this year whatever the date (`inYear`); `minDaysAgo`: a commission is late only 30 days
// and 5 business days after funding, so the late file joins this year from 40 days in; the renewal file is always 190 days back (its check
// falls due 180 days after funding, on the renewal card, which reads every year).
export const DESK_HISTORY = [
  { label: "Bakery ovens", industry: "Bakery", daysAgo: 190, minDaysAgo: 0, inYear: false, dollars: 40_000, paid: true, clawback: false },
  { label: "Delivery van", industry: "Florist", daysAgo: 130, minDaysAgo: 0, inYear: true, dollars: 30_000, paid: true, clawback: true },
  { label: "Salon chairs", industry: "Hair salon", daysAgo: 95, minDaysAgo: 40, inYear: true, dollars: 25_000, paid: false, clawback: false }, // late
  { label: "Second kitchen", industry: "Restaurant", daysAgo: 60, minDaysAgo: 0, inYear: true, dollars: 45_000, paid: true, clawback: false },
  { label: "Cold storage", industry: "Grocery", daysAgo: 25, minDaysAgo: 0, inYear: true, dollars: 35_000, paid: false, clawback: false }, // not due yet
] as const;
type DeskFunded = (typeof DESK_HISTORY)[number];
const DESK_SPAN = 130; // the longest days back of a file kept in this year: early in the year the others shrink with it, in order

/** The day a history file funded (fix round 1, I1): `daysAgo` back once the year is old enough, else spread over this year's days so far. */
export function deskFundedOn(today: string, h: Pick<DeskFunded, "daysAgo" | "minDaysAgo" | "inYear">): string {
  const into = daysBetween(`${today.slice(0, 4)}-01-01`, today);
  const back = h.inYear && into >= h.minDaysAgo ? Math.max(h.minDaysAgo, Math.round((h.daysAgo * Math.min(DESK_SPAN, into)) / DESK_SPAN)) : h.daysAgo;
  return addDays(today, -back);
}

// Three months of a business's statements (SAMPLE): the 3 months before the client's month, deposits a little higher each month, the
// deposits that are not sales left out, one NSF in the middle month; the flag is one the reader's own page check raises (its words).
function deskStatements(clock: Clock, deal: number, depositsCents: number, confirmed: boolean): DemoStatements {
  const months = [3, 2, 1].map((back) => {
    const d = new Date(`${clock.today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - back);
    return d.toISOString().slice(0, 7);
  });
  const step = [0, 260_000, 410_000];
  return {
    deal,
    months: months.map((month, i) => ({
      month,
      beginningCents: 1_640_000 + i * 90_000,
      endingCents: 1_730_000 + i * 90_000,
      depositsCents: depositsCents + step[i]!,
      withdrawalsCents: depositsCents + step[i]! - 90_000,
      nonSalesCents: 250_000,
      averageBalanceCents: 1_850_000 + i * 40_000,
      lowestCents: 420_000 + i * 15_000,
      nsfDates: i === 1 ? [`${month}-12`] : [],
    })),
    flag: { month: 1, kind: "lender_not_read", page: 3, detail: "Possible lender payment not read on page 3 (1 on the page, 0 listed)." },
    confirmed,
  };
}

function deskPlan(clock: Clock, deal: (label: string) => number, deals: DemoDeal[]): DemoDesk {
  const today = clock.today;
  return {
    broker: {
      legal_name: "Trifecta Funding (Demo) LLC",
      address: "500 Meridian Avenue, Suite 900, New York, NY 10001",
      phone: "+12125550142",
      email: "funding@example.com",
      privacy_policy_url: "https://example.com/privacy",
    },
    slug: "trifecta-funding-demo",
    applicants: [
      {
        first: "Priya",
        last: "Raman",
        email: "praman.demo@example.com",
        phone: "+12125550163",
        share: 100,
        texts: false,
        step2: {
          legal_name: "Raman Floral Studio LLC (Demo)", dba: "", entity_type: "LLC", industry: "Florist", state: "NY", started: "2021-04",
          monthly_sales_cents: 4_200_000, credit_range: "700-749", owners: [],
          // Task F2-C1 (funding F-2 spec §6.2): made-up address, sales and place of business
          business_street: "210 Demo Avenue", business_city: "Brooklyn", business_zip: "11201", incorporation_state: "NY", annual_sales_cents: 50_400_000,
          property_type: "Rent", property_current: true, landlord_name: "Demo Street Realty", seasonal: true, has_advances: false,
        },
        step3: null, // stopped after step 2: the portal opens on step 3
        home: null,
        sign: false,
      },
      {
        first: "Marcus",
        last: "Bell",
        email: "mbell.demo@example.com",
        phone: "+16465550177",
        share: 100,
        texts: true,
        step2: {
          legal_name: "Bell & Daughters Bakery LLC (Demo)", dba: "", entity_type: "LLC", industry: "Bakery", state: "NY", started: "2019-06",
          monthly_sales_cents: 6_800_000, credit_range: "650-699", owners: [],
          business_street: "48 Sample Street", business_city: "Queens", business_zip: "11101", incorporation_state: "NY", annual_sales_cents: 81_600_000,
          card_sales_cents: 2_500_000, property_type: "Mortgage", property_current: true, seasonal: false, has_advances: false, // its matching as before
        },
        step3: { amount_cents: 4_000_000, use_of_funds: "A second oven and a walk-in cooler", needed_by: null, kind: "Term loan", business_purpose: true },
        home: { home_street: "12 Example Lane", home_city: "Queens", home_state: "NY", home_zip: "11102" },
        sign: true,
      },
    ],
    review: deskStatements(clock, deal("Payroll bridge"), 4_900_000, false),
    lendersDeal: deal("Equipment upgrade"),
    stuck: deal("Inventory for the busy season"),
    portal: {
      deal: deal("Seasonal inventory"),
      statements: deskStatements(clock, deal("Seasonal inventory"), 6_150_000, true),
      // two offers for the $30,000 asked, each as its lender states it (SAMPLE figures, marked as demo figures in the lender's own words)
      offers: [
        {
          lender: "Example Capital (Demo)",
          product: "Term loan",
          offer: {
            amount_cents: 3_000_000, net_disbursed_cents: 2_940_000, total_repayment_cents: 3_690_000, payment_cents: 307_500, payment_frequency: "Monthly", payment_every: "monthly",
            term_months: 12, term_text: "12 months", rate_text: "24.9% APR (demo figure)", apr_bp: 2490, apr_basis: "stated",
            lender_fees_cents: 60_000, fees_text: "Origination fee, 2% of the amount (demo figure)", personal_guarantee: true,
            expires_on: addDays(today, 10), basis_amount_cents: 3_000_000,
          },
        },
        {
          lender: "Sample Funding (Demo)",
          product: "Merchant cash advance",
          offer: {
            amount_cents: 3_000_000, net_disbursed_cents: 2_925_000, total_repayment_cents: 3_990_000, payment_cents: 28_500, payment_frequency: "Each business day", payment_every: "daily",
            term_months: 7, term_text: "About 7 months", rate_text: "1.33 factor (demo figure)", factor_rate: 1.33, apr_bp: 5120, apr_basis: "estimate",
            holdback_bp: 1000, holdback_text: "10% of daily card sales (demo figure)", lender_fees_cents: 75_000, fees_text: "Underwriting fee (demo figure)",
            personal_guarantee: false, expires_on: addDays(today, 12), basis_amount_cents: 3_000_000, // no advance to pay off: no payoff figure
          },
        },
      ],
      stip: { lender: "Sample Funding (Demo)", title: "A voided business check", itemKey: "voided_check", dueOn: addDays(today, 5) },
      textsAt: deals[deal("Seasonal inventory")]!.createdAt,
      linkExpiresOn: addDays(today, 14),
    },
    history: DESK_HISTORY.map((h) => {
      const fundedOn = deskFundedOn(today, h);
      const at = clock.at(fundedOn, "11:00"); // as the builder opens the file 21 days before (buildClient)
      const paidOn = addDays(fundedOn, Math.min(32, daysBetween(fundedOn, today)));
      const commission = h.dollars * 3; // Example Capital's term loan rule: 3% of the amount funded, in cents
      return {
        deal: deal(h.label),
        fundedOn,
        fundedAt: iso(Math.min(at, clock.now)),
        cents: h.dollars * 100,
        agreedAt: iso(at - 14 * DAY),
        sentAt: iso(at - 12 * DAY),
        decidedAt: iso(at - 10 * DAY),
        paid: h.paid ? { cents: commission, on: paidOn } : null,
        clawback: h.clawback
          ? { cents: commission / 3, on: addDays(paidOn, Math.min(38, daysBetween(paidOn, today))), reason: "The business paid the loan off early, inside the clawback window (sample)" }
          : null,
      };
    }),
    stopSharing: deal("Expansion term loan"),
  };
}

// ---------------------------------------------------------------- the 10/10 walk-through (Task C581, funding F-2 spec §16)

/** §16: the seeded funded file funded this many business days back (the seed asks SQL for the day: G4 counts the holidays there). */
export const WALK_FUNDED_BUSINESS_DAYS = 70;
/** §16: the seeded closed file closed this many days back, so its 120-day watch's midway check (60 days in) falls due today. */
export const WALK_CLOSED_DAYS = 60;

type WalkSend = {
  lender: string;
  product: string;
  status: "submitted" | "accepted" | "declined";
  sentAt: string;
  offerAt: string | null;
  decidedAt: string | null;
  declineCode: "time_in_business" | "cash_flow" | null;
};
// One file of the walk-through set: its own made-up person and business, the deal waiting at an open stage (its last moves), the
// permissions that share it with the lenders it went to (with the Fee Agreement where `agreement`), the sends, and how the seed closes it.
export type DemoWalkFile = {
  label: string; // the deal is "{label}: {last name}"
  person: { first: string; last: string; email: string; phone: string };
  business: string; // the contact's company
  stage: string; // the business funding stage it waits at until the seed closes it
  custom: Record<string, unknown>; // the deal's fields as a person types them (money in dollars)
  contactAt: string;
  emailConsent: string | null; // when the contact agreed to marketing email (steps 9 and 11 email about other funding)
  openedAt: string;
  moves: { from: string; to: string; at: string }[];
  agreedAt: string;
  agreement: boolean;
  sends: WalkSend[];
  close: { to: "funded" | "changed_mind" | "declined_by_all"; on: string; at: string };
};
export type DemoWalkThrough = {
  // the lender's offer as staff record it, the client's yes taken on a call (F2-2a), then the lender's acceptance and Mark funded
  funded: DemoWalkFile & { lender: string; cents: number; netCents: number; offer: DemoDeskOffer["offer"]; chosenAt: string; chosenNote: string };
  closed: DemoWalkFile;
  declined: DemoWalkFile;
};

/**
 * The walk-through set (§16 "Before the walk-through"), dated from the client's today, with the funded file's day as SQL counts it
 * (`fundedOn`, 70 business days back): a file funded then on a daily-payment offer under the Fee Agreement, a file closed 60 days ago after
 * it went to two lenders under the agreement, and a file every lender you work with declined. SAMPLE people, businesses and figures.
 */
export function walkThroughPlan(now: Date, timeZone: string, fundedOn: string): DemoWalkThrough {
  const clock = clockFor(now, timeZone);
  const later = (ms: number) => iso(ms + 5 * 60_000); // a consent noted as the contact came in

  // funded at 11:00: opened 21 days before, shared 14, sent 12, the offer 11, the client's yes 10, the lender's 9
  const funds = clock.at(fundedOn, "11:00");
  const opened = funds - 21 * DAY;
  const [sent, offer, chosen, accepted] = [12, 11, 10, 9].map((days) => funds - days * DAY) as [number, number, number, number];
  const funded: DemoWalkThrough["funded"] = {
    label: "Roaster expansion",
    person: { first: "Rosa", last: "Calloway", email: "rcalloway.demo@example.com", phone: "+17185550131" },
    business: "Calloway Coffee Roasters LLC (Demo)",
    stage: "closing",
    custom: {
      product: "Merchant cash advance", amount_requested: 40_000, use_of_funds: "A second roaster and green coffee stock", entity_type: "LLC", state: "NY",
      industry: "Coffee roaster", months_in_business: 40, monthly_revenue_stated: 55_000, credit_range_stated: "650-699", avg_monthly_deposits: 52_000,
      lowest_monthly_deposits: 38_000, nsfs_90d: 0, positions: 0,
    },
    contactAt: iso(opened - 2 * DAY),
    emailConsent: later(opened - 2 * DAY),
    openedAt: iso(opened),
    moves: [
      { from: "submitted", to: "decisions_in", at: iso(offer) },
      { from: "decisions_in", to: "offer_accepted", at: iso(chosen) },
      { from: "offer_accepted", to: "closing", at: iso(accepted) },
    ],
    agreedAt: iso(funds - 14 * DAY),
    agreement: true,
    sends: [{ lender: "Sample Funding (Demo)", product: "Merchant cash advance", status: "accepted", sentAt: iso(sent), offerAt: iso(offer), decidedAt: iso(accepted), declineCode: null }],
    close: { to: "funded", on: fundedOn, at: iso(funds) },
    lender: "Sample Funding (Demo)",
    cents: 4_000_000,
    netCents: 3_900_000,
    // 130 payments of $400 each business day pay back $52,000: 70 of them are $28,000, about 54% (F2-F reads payment, payback, how often)
    offer: {
      amount_cents: 4_000_000, net_disbursed_cents: 3_900_000, total_repayment_cents: 5_200_000, payment_cents: 40_000, payment_frequency: "Each business day",
      payment_every: "daily", term_months: 6, term_text: "About 6 months", rate_text: "1.30 factor (demo figure)", factor_rate: 1.3, lender_fees_cents: 100_000,
      fees_text: "Underwriting fee (demo figure)", personal_guarantee: false, expires_on: addDays(localDate(new Date(offer), timeZone), 14), basis_amount_cents: 4_000_000,
    },
    chosenAt: iso(chosen),
    chosenNote: "Rosa said yes to this offer on a call (demo note).",
  };

  // closed at 15:00, 60 days ago: opened 30 days before, shared 4 days in, sent to two lenders 2 days later, never answered
  const closes = clock.at(clock.ago(WALK_CLOSED_DAYS), "15:00");
  const cOpened = closes - 30 * DAY;
  const cAgreed = cOpened + 4 * DAY;
  const cSent = cAgreed + 2 * DAY;
  const closed: DemoWalkFile = {
    label: "Landscape trucks",
    person: { first: "Tobias", last: "Wren", email: "twren.demo@example.com", phone: "+19175550138" },
    business: "Wren Landscape Supply LLC (Demo)",
    stage: "submitted",
    custom: {
      product: "Term loan", amount_requested: 55_000, use_of_funds: "Two trucks for the spring season", entity_type: "LLC", state: "NJ", industry: "Landscaping",
      months_in_business: 60, monthly_revenue_stated: 70_000, credit_range_stated: "700-749", avg_monthly_deposits: 66_000, lowest_monthly_deposits: 48_000,
      nsfs_90d: 0, positions: 0,
    },
    contactAt: iso(cOpened - 3 * DAY),
    emailConsent: null,
    openedAt: iso(cOpened),
    moves: [
      { from: "docs_complete", to: "matching", at: iso(cAgreed + HOUR) },
      { from: "matching", to: "submitted", at: iso(cSent + HOUR) },
    ],
    agreedAt: iso(cAgreed),
    agreement: true,
    sends: ["Example Capital (Demo)", "Fictional Lending (Demo)"].map((lender, i): WalkSend => ({
      lender, product: "Term loan", status: "submitted", sentAt: iso(cSent + i * 30 * 60_000), offerAt: null, decidedAt: null, declineCode: null,
    })),
    close: { to: "changed_mind", on: clock.ago(WALK_CLOSED_DAYS), at: iso(closes) },
  };

  // declined at 14:00, 9 days ago: opened 20 days before, shared 2 days in, sent to every lender you work with the next day; each declined
  const dCloses = clock.at(clock.ago(9), "14:00");
  const dOpened = dCloses - 20 * DAY;
  const dAgreed = dOpened + 2 * DAY;
  const dSent = dAgreed + DAY;
  const declines = [
    ["Example Capital (Demo)", "time_in_business"],
    ["Sample Funding (Demo)", "cash_flow"],
    ["Fictional Lending (Demo)", "time_in_business"],
  ] as const;
  const declined: DemoWalkFile = {
    label: "Wide-format printer",
    person: { first: "Ines", last: "Farraday", email: "ifarraday.demo@example.com", phone: "+16465550144" },
    business: "Farraday Print Shop LLC (Demo)",
    stage: "decisions_in",
    custom: {
      product: "Term loan", amount_requested: 35_000, use_of_funds: "A wide-format printer", entity_type: "LLC", state: "NY", industry: "Print shop",
      months_in_business: 9, monthly_revenue_stated: 14_000, credit_range_stated: "600-649", avg_monthly_deposits: 13_000, lowest_monthly_deposits: 9_000,
      nsfs_90d: 1, positions: 0,
    },
    contactAt: iso(dOpened - DAY),
    emailConsent: later(dOpened - DAY),
    openedAt: iso(dOpened),
    moves: [
      { from: "matching", to: "submitted", at: iso(dSent + HOUR) },
      { from: "submitted", to: "decisions_in", at: iso(dSent + declines.length * DAY + HOUR) },
    ],
    agreedAt: iso(dAgreed),
    agreement: false,
    sends: declines.map(([lender, code], i): WalkSend => ({
      lender, product: "Term loan", status: "declined", sentAt: iso(dSent), offerAt: null, decidedAt: iso(dSent + (i + 1) * DAY), declineCode: code,
    })),
    close: { to: "declined_by_all", on: clock.ago(9), at: iso(dCloses) },
  };
  return { funded, closed, declined };
}

const SPECS: Spec[] = [
  {
    key: "northside",
    name: "Northside Heating & Air (Demo)",
    pack: "hvac",
    timeZone: "America/Chicago",
    office: { name: "Main office", address: "2200 Industrial Park Road", area: "312" },
    areas: ["312", "773", "708"],
    counts: { fresh: 7, recent: 9, old: 12, imported: 6 },
    maxOverdue: 3,
    // Healthy and live: active, live for 188 days, term ends in 165 days. On Starter, whose AI Plus has 85% of its message cap used this
    // month, so the notice shows (staff see it: DEMO_STAFF).
    plan: "starter",
    aiShare: 0.85,
    // three web leads for Speed to lead's sample runs: two with an email address, one with only a phone number
    webLeads: [
      { hoursAgo: 76, email: true },
      { hoursAgo: 50, email: false },
      { hoursAgo: 12, email: true },
    ],
    billing: (today) => billing("starter", "active", addDays(today, -200), addDays(today, -188), addDays(today, 165)),
    deals: [
      ["sales", "new_lead", 350, "AC not cooling"], ["sales", "new_lead", 350, "No heat call"],
      ["sales", "diagnostic_booked", 425, "Furnace diagnostic"], ["sales", "diagnostic_booked", 380, "Heat pump diagnostic"],
      ["sales", "diagnostic_complete", 1450, "Compressor repair"], ["sales", "diagnostic_complete", 6800, "Furnace replacement quote"],
      ["sales", "estimate_presented", 980, "AC repair estimate"], ["sales", "estimate_presented", 7400, "Full system replacement"],
      ["sales", "options_presented", 8900, "Good, better, best replacement"], ["sales", "options_presented", 10200, "Heat pump upgrade"],
      ["sales", "financing_pending", 9600, "Replacement, financed"], ["sales", "financing_pending", 11800, "Furnace and AC, financed"],
      ["sales", "sold", 7500, "AC replacement"], ["sales", "sold", 6950, "Furnace replacement"], ["sales", "sold", 5400, "Ductless mini-split"],
      ["sales", "sold", 9800, "Heat pump install", { lastMonth: true }],
      ["sales", "lost", 8200, "Replacement, price"], ["sales", "lost", 640, "Repair, went elsewhere"],
      ["delivery", "scheduled", 6950, "Install: furnace replacement"], ["delivery", "in_progress", 5400, "Install: ductless mini-split"],
      ["memberships", "offered", 199, "Maintenance plan offer"], ["memberships", "enrolled", 262.5, "Annual maintenance plan"],
      ["memberships", "enrolled", 249, "Annual maintenance plan"], ["memberships", "renewal_due", 199, "Plan renewal"],
      ["memberships", "renewed", 262.5, "Plan renewal"], ["memberships", "lapsed", 175, "Plan lapsed"],
      ["unsold_estimates", "follow_up_3d", 7800, "Replacement estimate"], ["unsold_estimates", "nurture_30_90d", 8600, "Replacement estimate"],
    ],
  },
  {
    key: "clearflow",
    name: "Clearflow Plumbing (Demo)",
    pack: "plumbing",
    timeZone: "America/Chicago",
    office: { name: "Shop", address: "815 Rail Yard Court", area: "773" },
    areas: ["773", "312", "630"],
    counts: { fresh: 5, recent: 8, old: 11, imported: 5 },
    maxOverdue: 6,
    // Past due: live for 125 days, card declined, a task 6 days overdue as well. A web lead that left only a phone number (its Speed to
    // lead run fails: the owner set the first email to stop the run when it cannot go out).
    webLeads: [{ hoursAgo: 30, email: false }],
    plan: "starter",
    billing: (today) => billing("starter", "past_due", addDays(today, -140), addDays(today, -125), addDays(today, 225), "Card declined twice; retry scheduled. (Sample note.)"),
    deals: [
      ["sales", "new_call", 280, "Leak under the sink"], ["sales", "new_call", 390, "No hot water"],
      ["sales", "dispatched", 340, "Clogged main drain"], ["sales", "dispatched", 215, "Toilet repair"],
      ["sales", "on_site", 480, "Water heater leak"],
      ["sales", "repair_approved", 341, "Faucet and supply lines"], ["sales", "repair_approved", 465, "Garbage disposal replacement"], ["sales", "repair_approved", 289, "Hose bib repair"],
      ["sales", "lost", 260, "Drain cleaning, went elsewhere"],
      ["large_ticket", "estimate_requested", 2800, "Water heater replacement"], ["large_ticket", "camera_inspection", 3900, "Sewer line replacement"],
      ["large_ticket", "options_presented", 4000, "Repipe with PEX"], ["large_ticket", "financing", 3600, "Tankless conversion"],
      ["large_ticket", "sold", 2500, "Water heater swap"], ["large_ticket", "sold", 3200, "Sewer spot repair", { lastMonth: true }], ["large_ticket", "lost", 4200, "Repipe, price"],
      ["delivery", "permit", 4000, "Repipe install"], ["delivery", "scheduled", 2500, "Install: water heater swap"], ["delivery", "invoiced", 3200, "Invoice: sewer spot repair"],
      ["memberships", "offered", 175, "Annual inspection plan offer"], ["memberships", "enrolled", 199, "Annual inspection plan"], ["memberships", "enrolled", 262.5, "Annual inspection plan"],
      ["memberships", "renewal_due", 199, "Plan renewal"], ["memberships", "renewed", 175, "Plan renewal"],
    ],
  },
  {
    key: "summit",
    name: "Summit Roofing (Demo)",
    pack: "roofing",
    timeZone: "America/Denver",
    office: { name: "Main office", address: "47 Foothill Commerce Drive", area: "303" },
    areas: ["303", "720", "970"],
    counts: { fresh: 8, recent: 10, old: 12, imported: 6 },
    maxOverdue: 3,
    // Renewal due: the 12-month term ends in 20 days. The custom build is on Growth with no add-on (the only live add-on is the lender
    // hub, which a roofer would not buy).
    plan: "growth",
    billing: (today) => billing("growth", "active", addDays(today, -345), addDays(today, -335), addDays(today, 20)),
    customBuild: SUPPLEMENTS,
    deals: [
      ["sales", "new_lead", 9605, "Roof replacement"], ["sales", "new_lead", 7200, "Garage re-roof"],
      ["sales", "inspection_booked", 9605, "Inspection: shingle roof"], ["sales", "inspected", 11800, "Inspected: full replacement"],
      ["sales", "proposal_sent", 10400, "Proposal: architectural shingle"], ["sales", "follow_up", 14200, "Proposal: metal roof"],
      ["sales", "signed", 9605, "Retail roof replacement"], ["sales", "signed", 8300, "Retail re-roof", { lastMonth: true }], ["sales", "lost", 12100, "Proposal, price"],
      ["insurance_claim", "storm_lead", 0, "Storm lead"], ["insurance_claim", "free_inspection", 0, "Free inspection booked"], ["insurance_claim", "damage_found", 9605, "Hail damage found"],
      ["insurance_claim", "claim_filed", 9605, "Claim filed"], ["insurance_claim", "adjuster_meeting", 10200, "Adjuster meeting set"], ["insurance_claim", "scope_received", 8900, "Scope received"],
      ["insurance_claim", "supplement_submitted", 11300, "Supplement submitted"], ["insurance_claim", "contract_signed", 9605, "Insurance contract signed"], ["insurance_claim", "contract_signed", 12400, "Insurance contract signed"],
      ["insurance_claim", "claim_denied", 9605, "Claim denied"],
      ["delivery", "deposit_collected", 9605, "Production: deposit collected"], ["delivery", "material_ordered", 8300, "Production: material ordered"],
      ["delivery", "production_scheduled", 12400, "Production scheduled"], ["delivery", "installed", 9605, "Installed, final inspection pending"], ["delivery", "invoiced", 8300, "Invoice: depreciation release"],
      // SAMPLE amounts: the extra supplements pipeline (no pack basis; roughly 10-40% of a $9,605 roof).
      ["insurance_supplements", "supplement_needed", 2400, "Ridge vent and drip edge"], ["insurance_supplements", "supplement_needed", 1850, "Code upgrade: ice and water shield"],
      ["insurance_supplements", "photos_sent", 3200, "Decking replacement"], ["insurance_supplements", "adjuster_reviewing", 2750, "Gutter and flashing"],
      ["insurance_supplements", "adjuster_reviewing", 4100, "Second layer tear-off"], ["insurance_supplements", "approved", 3600, "Decking replacement"],
      ["insurance_supplements", "approved", 2100, "Ridge vent and drip edge"], ["insurance_supplements", "denied", 5200, "Interior water damage"],
    ],
  },
  {
    key: "hartley",
    name: "Hartley & Cole Law (Demo)",
    pack: "law-firm",
    timeZone: "America/New_York",
    office: { name: "Midtown office", address: "310 Meridian Plaza, Suite 1200", area: "212" },
    areas: ["212", "646", "718"],
    counts: { fresh: 5, recent: 9, old: 10, imported: 4 },
    maxOverdue: 2,
    // Onboarding slow: started 15 business days ago and not live yet.
    plan: "growth",
    billing: (today) => {
      const started = businessDaysBefore(today, 15);
      return billing("growth", "active", started, null, addDays(started, 365), "Onboarding: intake forms in, compliance step pending. (Sample note.)");
    },
    deals: [
      // SAMPLE fees, near the law pack's ROI input (fee per retained client $3,000 to $5,000).
      ["intake", "new_inquiry", 3500, "Divorce inquiry"], ["intake", "contact_attempted", 4800, "Car accident inquiry"],
      ["intake", "contacted", 2200, "Estate planning inquiry"], ["intake", "intake_screening", 3800, "Custody modification"],
      ["intake", "conflict_check", 4800, "Slip and fall"], ["intake", "conflict_cleared", 3000, "Prenuptial agreement"],
      ["intake", "consult_scheduled", 2800, "Will and trust package"], ["intake", "consult_held", 4200, "Uncontested divorce"],
      ["intake", "engagement_sent", 3500, "Custody agreement"],
      ["intake", "engagement_signed", 3000, "Will and trust package"], ["intake", "engagement_signed", 4800, "Rear-end collision"], ["intake", "engagement_signed", 2500, "Power of attorney and will", { lastMonth: true }],
      ["intake", "lost", 3500, "Divorce, chose another firm"], ["intake", "lost", 4000, "Custody, not ready"],
      ["nurture", "nurturing", 3200, "Estate planning, revisit in spring"], ["nurture", "nurturing", 3800, "Family matter, not ready"], ["nurture", "ready_to_talk", 2900, "Prenuptial agreement"],
      ["past_client", "review_requested", 0, "Review request"], ["past_client", "referral_asked", 0, "Referral ask"], ["past_client", "referral_received", 3600, "Referral from a past client"],
      ["referral_partner", "partner_identified", 0, "Referral partner: estate accountant"], ["referral_partner", "active_referrer", 0, "Referral partner: mediator"],
    ],
  },
  {
    key: "trifecta",
    name: "Trifecta (Demo)",
    pack: "ai-agency",
    timeZone: "America/Chicago",
    office: { name: "Studio", address: "1 Harbor Light Drive", area: "312" },
    areas: ["312", "214", "720", "646"],
    counts: { fresh: 6, recent: 8, old: 12, imported: 8 },
    maxOverdue: 3,
    plan: "own", // the agency's own account: no pack makes it one (PL6), so the owner marks it (client_internal_set), the go-live step done in the demo (PL14)
    billing: () => null, // the agency's own CRM is not a billed client
    // Deal values are first-year contract value: setup fee plus 12 months of the retainer, at the launch prices (FR72: Starter 497 + 12 x 497
    // = 6,461; Growth 1,497 + 12 x 997 = 13,461; Complete 2,997 + 12 x 2,297 = 30,561); a renewal is 12 months of the retainer, at the
    // client's own plan. The four demo clients appear again in Onboarding, Renewals and Support under their own names.
    deals: [
      ["sales", "sourced", STARTER, "Bayfield Heating & Cooling (Demo): Starter plan", { who: "bayfield" }], ["sales", "sourced", STARTER, "Ironwood Plumbing (Demo): Starter plan", { who: "ironwood" }],
      ["sales", "contacted", GROWTH, "Summerlin Roofing (Demo): Growth plan", { who: "summerlin" }], ["sales", "contacted", GROWTH, "Larkspur Family Law (Demo): Growth plan", { who: "larkspur" }],
      ["sales", "replied", GROWTH, "Redcliff Mechanical (Demo): Growth plan", { who: "redcliff" }], ["sales", "demo_done", STARTER, "Tideway Plumbing & Drain (Demo): Starter plan", { who: "tideway" }],
      ["sales", "discovery_held", GROWTH, "Prairie Gate Roofing (Demo): Growth plan", { who: "prairie", checklist: true }], ["sales", "breakdown_delivered", GROWTH, "Kestrel Air Systems (Demo): Growth plan", { who: "kestrel" }],
      ["sales", "proposal_sent", COMPLETE, "Halvorsen & Pike Injury Law (Demo): Complete plan", { who: "halvorsen", checklist: true }],
      ["sales", "contract_out", GROWTH, "Copperline Plumbing (Demo): Growth plan", { who: "copperline", checklist: true }],
      ["sales", "won", GROWTH, "Lone Pine Air & Heat (Demo): Growth plan", { who: "lonepine" }], ["sales", "won", STARTER, "Westbrook Roofing (Demo): Starter plan", { who: "westbrook" }],
      ["sales", "lost", GROWTH, "Hollis Estate Law (Demo): Growth plan", { who: "hollis" }],
      ["delivery", "paid", GROWTH, "Lone Pine Air & Heat (Demo): onboarding", { who: "lonepine" }], ["delivery", "intake_sent", STARTER, "Westbrook Roofing (Demo): onboarding", { who: "westbrook" }],
      ["delivery", "intake_complete", STARTER, "Ashgrove Plumbing (Demo): onboarding", { who: "ashgrove" }], ["delivery", "compliance_submitted", GROWTH, "Fairview Climate Control (Demo): onboarding", { who: "fairview" }],
      ["delivery", "build", GROWTH, "Hartley & Cole Law (Demo): onboarding", { who: "hartley", checklist: true }], ["delivery", "internal_test", GROWTH, "Marlow Heating & Air (Demo): onboarding", { who: "marlow" }],
      ["delivery", "client_test", STARTER, "Dunmore Roofing (Demo): onboarding", { who: "dunmore" }], ["delivery", "soft_launch", STARTER, "Pinecrest Plumbing (Demo): onboarding", { who: "pinecrest" }],
      ["delivery", "live", STARTER, "Northside Heating & Air (Demo): onboarding", { who: "northside", lastMonth: true }],
      ["delivery", "live", STARTER, "Clearflow Plumbing (Demo): onboarding", { who: "clearflow", lastMonth: true }],
      ["delivery", "live", GROWTH, "Summit Roofing (Demo): onboarding", { who: "summit", lastMonth: true }], ["delivery", "stalled", GROWTH, "Orchard Lane Law (Demo): onboarding", { who: "orchard" }],
      ["renewals", "upcoming", renewalYear("growth"), "Summit Roofing (Demo): renewal", { who: "summit" }], ["renewals", "renewal_sent", renewalYear("starter"), "Northside Heating & Air (Demo): renewal", { who: "northside" }],
      ["support", "triaged", 0, "Summit Roofing (Demo): add storm-season greeting", { who: "summit" }], ["support", "in_progress", 0, "Northside Heating & Air (Demo): update after-hours greeting", { who: "northside" }],
    ],
  },
  {
    key: "funding",
    name: "Trifecta Funding (Demo)",
    pack: "funding",
    timeZone: "America/New_York",
    office: { name: "Main office", address: "500 Meridian Avenue, Suite 900", area: "212" },
    areas: ["212", "646", "917", "718"],
    counts: { fresh: 6, recent: 9, old: 11, imported: 5 },
    maxOverdue: 3,
    plan: "own", // the funding pack is Trifecta's own account (FR70): every module, no fee (PL10)
    billing: () => null, // Trifecta's own funding business is not a billed client
    mainPipeline: "business_funding",
    openWithinDays: 6, // so only the stuck deal shows on Funding HQ as stuck (more than 7 days in a stage)
    // SAMPLE amounts requested, in dollars (all fictional). Business funding: a deal in every open stage, the stuck one 8 days in Docs
    // Needed, the one taken through every gate to Funded (it starts at Matching), and three lost. Business credit: a deal at Tier 2 with
    // two verified tradelines and three files made fundable (won: business credit is not a funding pipeline, so no Mark funded applies).
    deals: [
      ["business_funding", "new_application", 35000, "Working capital"], ["business_funding", "new_application", 60000, "Equipment purchase"],
      ["business_funding", "pre_qualified", 40000, "Second location"],
      ["business_funding", "docs_needed", 45000, "Inventory for the busy season", { stuckDays: 8, mine: true }], ["business_funding", "docs_needed", 25000, "Truck down payment"],
      ["business_funding", "docs_complete", 55000, "Kitchen remodel"], ["business_funding", "in_review", 30000, "Payroll bridge", { mine: true }],
      ["business_funding", "matching", 50000, "Expansion term loan", { custom: FUNDED_DEAL, mine: true }],
      // Task F1-8 fix round 1 (M1): the walk-through's Lenders and Offers files are term loans both active lenders fit, the owner's
      ["business_funding", "matching", 20000, "Equipment upgrade", { custom: { ...FUNDED_DEAL, amount_requested: 20000, use_of_funds: "Equipment upgrade", industry: "Auto repair" }, mine: true }],
      ["business_funding", "submitted", 45000, "Fleet expansion"],
      ["business_funding", "decisions_in", 30000, "Seasonal inventory", { custom: { ...FUNDED_DEAL, amount_requested: 30000, use_of_funds: "Seasonal inventory", industry: "Retail" }, mine: true }],
      ["business_funding", "offer_accepted", 60000, "Clinic build-out"], ["business_funding", "closing", 35000, "Working capital line"],
      // Task F1-8: files at Closing that the seed marks funded on earlier days (DESK_HISTORY), so Funding HQ has months of commissions
      ...DESK_HISTORY.map((h): Row => ["business_funding", "closing", h.dollars, h.label, { custom: { ...FUNDED_DEAL, amount_requested: h.dollars, use_of_funds: h.label, industry: h.industry }, funded: h, mine: true }]),
      ["business_funding", "declined_by_all", 60000, "Startup funding"], ["business_funding", "changed_mind", 15000, "Working capital"],
      ["business_funding", "not_qualified", 50000, "Acquisition"],
      ["personal_funding", "new_application", 15000, "Personal loan"], ["personal_funding", "readiness_review", 25000, "Debt consolidation"],
      ["business_credit", "entity_ein", 0, "Business credit setup"], ["business_credit", "starter_tradelines", 0, "Starter vendor accounts"],
      ["business_credit", "tier_2", 0, "Tier 2 accounts"],
      ["business_credit", "fundable", 0, "Business credit file"], ["business_credit", "fundable", 0, "Business credit file"],
      ["business_credit", "fundable", 0, "Business credit file", { lastMonth: true }],
    ],
    funding: (clock, deals) => fundingPlan(clock, deals),
  },
];

// ---------------------------------------------------------------- building one client

// The monthly AI message cap of a spec's plan, in the offer the demo agency saves (one location: every demo client has one).
function messageCap(spec: Spec): number {
  const setup = offerSetup(DEFAULT_OFFER);
  const tier = spec.plan === "own" ? null : setup.plans[spec.plan].ai_tier;
  return (tier === null ? null : clientCap(setup.ai[tier].caps.ai_messages, 1)) ?? fail(`${spec.key}: its plan has no AI message cap to use a share of`);
}

type Stage = { key: string; kind: "open" | "won" | "lost" };

/** The source a web lead's form sends, and the name of the client's lead webhook it posts to (demoWorkflows). */
export const WEB_LEAD_SOURCE = "Website form";

// A lead that came in through the client's lead webhook `hoursAgo` hours before now, as the website form sends one: a made-up name (a first
// and a last name the client does not use yet, where there is one), the first free number of the office's area code (555-0100 to 555-0199), an email address or none,
// and the form's source. It is made after every random draw, so the rest of the plan is the same with or without it.
function webLead(contacts: DemoContact[], officePhone: string, area: string, now: number, lead: { hoursAgo: number; email: boolean }): DemoContact {
  const names = new Set(contacts.map((c) => `${c.firstName} ${c.lastName}`));
  const free = (list: string[], used: Set<string>) => list.find((n) => !used.has(n));
  const first = free(FIRST, new Set(contacts.map((c) => c.firstName))) ?? FIRST.find((f) => LAST.some((l) => !names.has(`${f} ${l}`))) ?? fail("no made-up name left");
  const last = free(LAST.filter((l) => !names.has(`${first} ${l}`)), new Set(contacts.map((c) => c.lastName))) ?? LAST.find((l) => !names.has(`${first} ${l}`)) ?? fail("no made-up name left");
  const phones = new Set([officePhone, ...contacts.map((c) => c.phone)]);
  const phone = Array.from({ length: 100 }, (_, i) => `+1${area}5550${100 + i}`).find((p) => !phones.has(p)) ?? fail(`no free 555-01xx number in ${area}`);
  const createdAt = iso(Math.round((now - lead.hoursAgo * HOUR) / 1000) * 1000);
  const email = lead.email ? `${first}.${last}@example.com`.toLowerCase() : null;
  return { firstName: first, lastName: last, email, phone, source: WEB_LEAD_SOURCE, tags: [], custom: {}, createdAt, importedAt: null, mine: false, delivered: true };
}

function buildClient(spec: Spec, index: number, seed: number, nowDate: Date, packs: PackDefinition[]): DemoClient {
  const pack = packs.find((p) => p.key === spec.pack) ?? fail(`No pack ${spec.pack}`);
  const flavor = FLAVORS[spec.pack] ?? fail(`No flavor for ${spec.pack}`);
  const r = rng(seed + index * 7919);
  const clock = clockFor(nowDate, spec.timeZone);
  const ctx: Ctx = { r, clock };
  const { now } = clock;

  const pipelines = new Map<string, Stage[]>();
  for (const p of [...pack.pipelines, ...(spec.customBuild?.pipelines ?? [])]) pipelines.set(p.key, p.stages);
  const stagesOf = (pipeline: string) => pipelines.get(pipeline) ?? fail(`${spec.key}: no pipeline ${pipeline}`);
  const kindOf = (pipeline: string, stage: string) => stagesOf(pipeline).find((s) => s.key === stage)?.kind ?? fail(`${spec.key}: no stage ${pipeline}/${stage}`);

  // ---- contacts: old (the oldest `imported` of them came in by import), recent, and this week's new leads
  const { fresh, recent, old, imported } = spec.counts;
  const taken = new Set<string>();
  const people: { first: string; last: string }[] = [];
  while (people.length < fresh + recent + old) {
    const person = { first: pick(r, FIRST), last: pick(r, LAST) };
    if (!taken.has(`${person.first} ${person.last}`)) {
      taken.add(`${person.first} ${person.last}`);
      people.push(person);
    }
  }
  const phones = new Set<string>();
  const distinctSources = shuffle(r, [...new Set(flavor.sources)]);
  const contacts: DemoContact[] = people.map((person, i) => {
    const group = i < old ? "old" : i < old + recent ? "recent" : "fresh";
    const createdMs =
      group === "fresh" ? lerp(clock.weekStart, now, 0.03 + 0.94 * r()) : now - (group === "old" ? int(r, 35, 150) : int(r, 8, 34)) * DAY - int(r, 0, 23) * HOUR;
    const source = group === "fresh" && i - old - recent < distinctSources.length ? distinctSources[i - old - recent]! : pick(r, flavor.sources);
    let phone: string | null = null;
    if (group === "fresh" || chance(r, 0.9)) {
      do phone = phoneIn(r, pick(r, spec.areas));
      while (phones.has(phone));
      phones.add(phone);
    }
    const tags = new Set<string>(group === "fresh" ? [flavor.leadTag] : subset(r, flavor.repeatTags, 0, 2));
    for (const tag of flavor.sourceTags?.[source] ?? []) tags.add(tag);
    return {
      firstName: person.first,
      lastName: person.last,
      email: phone === null || chance(r, 0.92) ? `${person.first}.${person.last}@example.com`.toLowerCase() : null,
      phone,
      source,
      tags: [...tags],
      custom: flavor.contactCustom(ctx),
      createdAt: iso(createdMs),
      importedAt: group === "old" && i < imported ? iso(createdMs) : null,
      mine: chance(r, 0.6),
    };
  });
  const freshIds = contacts.flatMap((_, i) => (i >= old + recent ? [i] : []));
  const olderIds = shuffle(r, contacts.flatMap((_, i) => (i < old + recent ? [i] : [])));
  const oldIds = olderIds.filter((i) => i < old);
  const firstPipeline = spec.mainPipeline ?? pack.pipelines[0]?.key ?? fail("no pipeline");
  const earlyStages = new Set((stagesOf(firstPipeline).filter((s) => s.kind === "open").slice(0, 2)).map((s) => `${firstPipeline}/${s.key}`));
  const contactFor = new Map<string, number>(); // `who` -> contact
  const used = { fresh: 0, older: 0, old: 0 };

  // ---- deals
  const deals: DemoDeal[] = spec.deals.map(([pipeline, stage, dollars, label, opts]) => {
    const kind = kindOf(pipeline, stage);
    const early = earlyStages.has(`${pipeline}/${stage}`);
    const lastMonth = kind === "won" && opts?.lastMonth === true;
    // a stuck deal entered its stage at local noon `stuckDays` days ago (a whole number of calendar days, whatever the daylight saving)
    const stuckMs = kind === "open" && opts?.stuckDays !== undefined ? clock.at(clock.ago(opts.stuckDays), "12:00") : null;
    // Task F1-8 fix round 1 (M1, I2): a file the seed marks funded on an earlier day was opened 21 days before it and moved to Closing by then
    const fundedMs = kind === "open" && opts?.funded !== undefined ? clock.at(deskFundedOn(clock.today, opts.funded), "11:00") : null;
    let contact = opts?.who === undefined ? undefined : contactFor.get(opts.who);
    if (contact === undefined) {
      contact = early
        ? freshIds[used.fresh++ % freshIds.length]!
        : lastMonth || stuckMs !== null || fundedMs !== null
          ? oldIds[used.old++ % oldIds.length]!
          : olderIds[used.older++ % olderIds.length]!;
      if (opts?.who !== undefined) contactFor.set(opts.who, contact);
    }
    const person = contacts[contact]!;
    if (fundedMs !== null && Date.parse(person.createdAt) > fundedMs - 23 * DAY) {
      // the person was on file before the file opened: an older contact's first record moves back to then (imported then too, if it was)
      person.createdAt = iso(fundedMs - 23 * DAY);
      if (person.importedAt !== null) person.importedAt = person.createdAt;
    }
    const contactMs = Date.parse(person.createdAt);

    let createdMs: number;
    let closedMs: number | null = null;
    if (stuckMs !== null) {
      // made 3 days before it entered the stage, or then when the stage is the pipeline's first (no stage change to date it)
      createdMs = stagesOf(pipeline).find((s) => s.kind === "open")?.key === stage ? stuckMs : stuckMs - 3 * DAY;
    } else if (fundedMs !== null) {
      createdMs = fundedMs - 21 * DAY;
    } else if (kind === "open") {
      createdMs =
        early && contactMs >= clock.weekStart
          ? lerp(contactMs, now, 0.05 + 0.45 * r())
          : lerp(Math.max(contactMs, now - (spec.openWithinDays ?? 30) * DAY), now - 2 * HOUR, r());
    } else {
      if (kind === "won") {
        closedMs = lastMonth
          ? lerp(Math.max(contactMs + DAY, clock.monthStart - 25 * DAY), clock.monthStart - DAY, r())
          : lerp(Math.max(clock.monthStart, contactMs + HOUR), now, 0.05 + 0.9 * r());
      } else {
        closedMs = lerp(contactMs + DAY, now - HOUR, 0.4 + 0.55 * r());
      }
      createdMs = lerp(contactMs, closedMs, 0.1 + 0.5 * r());
    }
    const endMs = closedMs ?? (fundedMs !== null ? fundedMs - DAY : now);

    // stage_change history: the last three hops of the path from the pipeline's first stage to this one
    const open = stagesOf(pipeline).filter((s) => s.kind === "open").map((s) => s.key);
    const path = kind === "open" ? open.slice(0, open.indexOf(stage) + 1) : [...(kind === "won" ? open : open.slice(0, int(r, 1, open.length))), stage];
    const hops = path.length - 1;
    // spread between the deal's creation and now (or its close); a stuck deal's last hop is exactly when it entered the stage
    const hopAt = (i: number) => (stuckMs === null ? lerp(createdMs, endMs, (i + 1) / (hops + 1)) : lerp(createdMs, stuckMs, (i + 1) / hops));
    const moves = Array.from({ length: hops }, (_, i) => ({ from: path[i]!, to: path[i + 1]!, at: iso(hopAt(i)) })).slice(-3);

    const info: DealInfo = { pipeline, stage, status: kind, label, dollars };
    const tag = flavor.stageTags[`${pipeline}/${stage}`];
    if (tag !== undefined && !person.tags.includes(tag)) person.tags.push(tag);
    return {
      name: opts?.who === undefined ? `${label}: ${person.lastName}` : label,
      pipeline,
      stage,
      status: kind,
      valueCents: Math.round(dollars * 100),
      contact,
      createdAt: iso(createdMs),
      updatedAt: iso(closedMs ?? (moves.length ? Date.parse(moves[moves.length - 1]!.at) : createdMs)),
      closedAt: closedMs === null ? null : iso(closedMs),
      custom: { ...flavor.dealCustom(ctx, info), ...opts?.custom },
      mine: chance(r, 0.6) || opts?.mine === true, // drawn either way, so the other draws stay as they were
      moves,
    };
  });

  // ---- tasks (all for the demo owner): due today, overdue by days, upcoming, done
  const tasks: DemoTask[] = [];
  const dealOf = (contact: number) => deals.findIndex((d) => d.contact === contact && d.status === "open");
  const task = (dueMs: number, doneMs: number | null, checklist: DemoTask["checklist"] = null, title?: string, link?: { contact: number; deal: number | null }) => {
    const contact = link?.contact ?? pick(r, [...freshIds, ...olderIds]);
    const deal = link ? link.deal : chance(r, 0.6) ? dealOf(contact) : -1;
    tasks.push({ title: title ?? pick(r, flavor.tasks), dueAt: iso(dueMs), doneAt: doneMs === null ? null : iso(doneMs), contact, deal: deal !== null && deal >= 0 ? deal : null, checklist });
  };
  const times = ["09:00", "10:30", "13:00", "15:30"];
  for (let i = 0; i < 4; i++) task(lerp(now, clock.dayEnd - 1000, (i + 1) / 5), null); // due today: between now and the end of the local day
  for (let i = 0; i < 4; i++) task(clock.at(clock.ago(i === 0 ? spec.maxOverdue : int(r, 1, spec.maxOverdue)), pick(r, times)), null); // overdue by 1 to maxOverdue days
  for (let i = 0; i < 6; i++) task(clock.at(addDays(clock.today, int(r, 1, 7)), pick(r, times)), null);
  for (let i = 0; i < 6; i++) {
    const dueMs = clock.at(clock.ago(int(r, 1, 10)), pick(r, times));
    task(dueMs, Math.min(now, dueMs + int(r, 1, 20) * HOUR));
  }
  // stage checklists (the stages that have one in the pack). Where the pack's stage-checklist workflows run in the demo (Trifecta (Demo):
  // demoWorkflows), the deals marked `checklist` got theirs from that workflow's run when they entered the stage, as the engine adds them
  // (checklist_add): due from that moment, assigned to the deal's owner, and a task due before now has since been done. Elsewhere the
  // first open deal at each of the first three such stages gets its checklist tasks now, as the "add checklist" button does.
  const viaWorkflow = spec.deals.some((row) => row[4]?.checklist);
  if (viaWorkflow) {
    deals.forEach((deal, dealIndex) => {
      if (!spec.deals[dealIndex]![4]?.checklist) return;
      const items = pack.checklists?.[deal.pipeline]?.[deal.stage];
      if (!items || deal.status !== "open") fail(`${spec.key}: ${deal.name} is marked for a checklist its stage does not have`);
      const madeMs = checklistMadeAt(deal, now);
      for (const t of checklistTasks(items!, new Date(madeMs), spec.timeZone)) {
        const dueMs = Date.parse(t.due_at);
        tasks.push({
          title: t.title,
          dueAt: t.due_at,
          doneAt: dueMs < now ? iso(lerp(madeMs, Math.min(dueMs, now), 0.5)) : null,
          contact: deal.contact,
          deal: dealIndex,
          checklist: { pipeline: deal.pipeline, stage: deal.stage, item: t.checklist_item },
          createdAt: iso(madeMs),
          ...(!deal.mine && { unassigned: true }),
        });
      }
    });
  }
  const listed = new Set<string>();
  deals.forEach((deal, dealIndex) => {
    const key = `${deal.pipeline}/${deal.stage}`;
    const items = pack.checklists?.[deal.pipeline]?.[deal.stage];
    if (viaWorkflow || !items || deal.status !== "open" || listed.has(key) || listed.size >= 3) return;
    listed.add(key);
    for (const t of checklistTasks(items, nowDate, spec.timeZone)) {
      task(Date.parse(t.due_at), null, { pipeline: deal.pipeline, stage: deal.stage, item: t.checklist_item }, t.title, { contact: deal.contact, deal: dealIndex });
    }
  });

  // ---- timeline notes: on about half the deals and a third of the contacts without one
  const notes: DemoNote[] = [];
  deals.forEach((deal, dealIndex) => {
    if (chance(r, 0.6)) notes.push({ text: pick(r, flavor.notes), at: iso(lerp(Date.parse(deal.createdAt), deal.closedAt ? Date.parse(deal.closedAt) : now, 0.2 + 0.7 * r())), contact: deal.contact, deal: dealIndex });
  });
  contacts.forEach((contact, i) => {
    if (!deals.some((d) => d.contact === i) && chance(r, 0.35)) notes.push({ text: pick(r, flavor.notes), at: iso(lerp(Date.parse(contact.createdAt), now, 0.2 + 0.7 * r())), contact: i, deal: null });
  });

  // ---- consents: marketing opt-ins captured when the contact came in; one contact opted out (history: granted, then revoked)
  const consents: DemoConsent[] = [];
  contacts.forEach((contact, i) => {
    const capturedAt = iso(Math.min(now, Date.parse(contact.createdAt) + 5 * 60_000));
    if (contact.phone && chance(r, 0.65)) consents.push({ contact: i, channel: "sms", status: "granted", source: pick(r, ["Verbal, on the phone", "Signed paper form", "Entered by staff"]), evidence: "Consent noted by staff when the contact came in.", capturedAt });
    if (contact.email && chance(r, 0.5)) consents.push({ contact: i, channel: "email", status: "granted", source: "Entered by staff", evidence: "Agreed to email updates; noted by staff.", capturedAt });
  });
  const optedOut = contacts.findIndex((c, i) => c.phone && consents.some((x) => x.contact === i && x.channel === "sms"));
  if (optedOut >= 0) {
    const contact = contacts[optedOut]!;
    if (!contact.tags.includes("do_not_contact")) contact.tags.push("do_not_contact");
    consents.push({ contact: optedOut, channel: "sms", status: "revoked", source: "Entered by staff", evidence: "Asked not to be texted; noted by staff.", capturedAt: iso(lerp(Date.parse(contact.createdAt), now, 0.8)) });
  }

  const location = { name: spec.office.name, address: spec.office.address, phone: phoneIn(r, spec.office.area) };
  for (const lead of spec.webLeads ?? []) contacts.push(webLead(contacts, location.phone, spec.office.area, now, lead));

  return {
    key: spec.key,
    name: spec.name,
    packKey: spec.pack,
    packVersion: pack.version,
    timezone: spec.timeZone,
    location,
    customBuild: spec.customBuild ?? null,
    contacts,
    deals,
    tasks,
    notes,
    consents,
    billing: spec.billing(clock.today),
    plan: spec.plan,
    aiUse: spec.aiShare === undefined ? {} : { ai_messages: Math.round(messageCap(spec) * spec.aiShare) },
    ...(spec.funding && { funding: spec.funding(clock, deals) }),
  };
}

/** A fictional staff member of the demo workspace, assigned to two demo clients (by `key`), to show the app as staff see it. Never the
 *  ai-agency client: staff do not see the agency's own pipeline unless an owner assigns it (ruling TR3). */
export const DEMO_STAFF = { email: "demo-staff@trifecta.test", clientKeys: ["northside", "summit"] } as const;

/** The demo workspace's clients with all their sample records. `packs` are the merged packs (loadAllPacks()); `now` fixes every date. */
export function generateDemo({ seed, now, packs }: { seed: number; now: Date; packs: PackDefinition[] }): DemoClient[] {
  return SPECS.map((spec, index) => buildClient(spec, index, seed, now, packs));
}

// ---------------------------------------------------------------- workflows (engine Task 19)

/** A task a sample run made (create_task, or a blocked send's on_fail task). */
export type DemoRunTask = { title: string; createdAt: string; dueAt: string; doneAt: string | null };

/** One step of a sample run, at its node, as the engine records it: one step run per step (a wait has two, setting it and waking). */
// `textBlocked`: the step was a text the gate refused first (Task 30), so its email fallback went in its place: the reason in the text's line.
export type DemoRunStep = { node: string; at: string; textBlocked?: string } & (
  | { did: "deal"; name: string; pipeline: string; stage: string } // create_deal: a deal in the client's first pipeline, first open stage
  | { did: "tag"; tag: string } // add_tag
  | { did: "message"; channel: "email"; purpose: "transactional" | "marketing"; subject: string; body: string; status: "demo" } // "Demo: not sent"
  | { did: "blocked"; channel: "email"; reason: string; then: "task"; task: DemoRunTask } // the send was blocked: the step's on_fail task
  | { did: "blocked"; channel: "email"; reason: string; then: "stop" } // the send was blocked and the step's on_fail stops the run: failed here
  | { did: "blocked"; channel: "sms"; reason: string; then: "continue" } // a text with no email fallback was blocked; its on_fail goes on
  | { did: "notice"; text: string } // internal_notice: the in-app alert to the owners and admins (a new lead's deal has no owner yet)
  | { did: "branch"; branch: number | "else" } // if_else: the path taken (fix round 1: Speed to lead goes on only while the deal is new)
  | { did: "wait"; until: string; event: string } // an event wait set, with the time it gives up and the event it waits for
  | { did: "timeout" } // that time ran out: its on_timeout steps
  | { did: "task"; task: DemoRunTask } // create_task
  | { did: "checklist"; tasks: number[] } // add_stage_checklist: the client's checklist tasks it added (indexes into tasks)
);

/** A sample run of a switched-on template, on the workflow's live version (the template, with the plan's changes): completed after its
 *  last step, failed at a blocked send whose step stops the run, or active at a wait that gives up after now (Task 100b: Speed to lead
 *  follows a lead up for 7 days). */
export type DemoRun = {
  workflow: string; // the template's key, as apply_pack installs it
  trigger: string; // the id of the template's trigger that started it
  subject: "contact" | "opportunity";
  contact: number; // index into contacts
  deal: number | null; // index into deals: the run's own deal (an opportunity subject)
  startedAt: string;
  status: "completed" | "failed" | "active";
  steps: DemoRunStep[];
};

/** A change the owner made to an installed template and published as its next version, as the builder does: a step's "if it fails". */
export type DemoChange = { workflow: string; node: string; onFail: { mode: "stop" } };

/** Which of a client's templates the demo switches on, its lead webhook (the inbound endpoint the owner makes for the leads that start
 *  Speed to lead, or null), the changes the owner published first, and the sample runs they have had. */
export type DemoWorkflowPlan = { on: string[]; webhook: string | null; changes: DemoChange[]; runs: DemoRun[] };

const MINUTE = 60_000;
const LEAD_TEMPLATE = "speed_to_lead";
type Outcome = { sent: true } | { blocked: string };

function templateOf(pack: PackDefinition, key: string): WorkflowDefinition {
  const template = pack.workflows?.[key] ?? fail(`The ${pack.key} pack has no workflow template ${key}`);
  const parsed = parseDefinition(template.definition, "strict");
  return parsed.ok ? parsed.def : fail(`The ${pack.key} pack's template ${key} does not read`);
}

/** A definition with the owner's changes made to it (a step's "if it fails"); the seed publishes exactly this as the next version. */
export function withChanges(def: WorkflowDefinition, key: string, changes: DemoChange[]): WorkflowDefinition {
  const out = structuredClone(def);
  for (const change of changes.filter((c) => c.workflow === key)) {
    const node = walkNodes(out).find(({ node: n }) => n.id === change.node)?.node ?? fail(`${key} has no step ${change.node}`);
    if (node.type !== "action") fail(`${key}: ${change.node} is not an action`);
    (node as Extract<WorkflowNode, { type: "action" }>).on_fail = change.onFail;
  }
  return out;
}

// A task a run made: done 40 minutes later once it was due more than a day before now (someone did it), else still open, so no sample
// run leaves work overdue by days (HQ's "Overdue work").
function runTask(title: string, createdMs: number, dueMs: number, now: number): DemoRunTask {
  return { title, createdAt: iso(createdMs), dueAt: iso(dueMs), doneAt: dueMs < now - DAY ? iso(Math.min(now, createdMs + 40 * MINUTE)) : null };
}

// One run of the lead template (with the owner's changes) for a lead that arrived as `contact` (the run starts just after its contact is
// made) and did not reply, so each wait gives up and the follow-ups go too, until a wait that gives up after now: the run is still active
// there (Task 100b: Speed to lead follows a lead up for 7 days). Each send is recorded "Demo: not sent", or blocked (`blocked`, a reason
// the engine gives a demo client too, such as NO_EMAIL or a text's NO_CONSENT), and then follows its step's own "if it fails" as the engine
// does: a task and on, on without one, or the run stops failed. A team notice is the owners' alert in the app (the new deal has no owner). The steps are the template's own, read from the pack, with its texts rendered as the
// engine renders them; a step kind or "if it fails" this walk does not know stops the seed rather than invent a result.
function leadRun(client: DemoClient, pack: PackDefinition, contact: number, outcome: Outcome, now: number, changes: DemoChange[] = []): DemoRun {
  const def = withChanges(templateOf(pack, LEAD_TEMPLATE), LEAD_TEMPLATE, changes);
  const trigger = def.triggers.find((t) => t.kind === "lead.received") ?? fail(`${LEAD_TEMPLATE} has no lead trigger`);
  const person = client.contacts[contact] ?? fail(`${client.key}: no contact ${contact}`);
  const pipeline = pack.pipelines[0] ?? fail(`${pack.key}: no pipeline`);
  const stage = pipeline.stages.find((s) => s.kind === "open") ?? fail(`${pack.key}: no open stage in ${pipeline.key}`);
  const placeholders: PlaceholderContext = {
    client: { name: client.name, timezone: client.timezone, booking_url: null, review_url: null },
    location: { phone: client.location.phone, address: client.location.address },
    contact: { first_name: person.firstName },
    appointment: null,
    invoice: null,
    owner: null,
    drafts: {},
    event: {},
    vars: {},
  };
  const render = (text: unknown): string => {
    const out = renderText(String(text), placeholders);
    return out.ok ? out.text : fail(`${client.key}: ${LEAD_TEMPLATE} cannot fill ${out.key}`);
  };
  const start = Date.parse(person.createdAt) + RUN_START_MS;
  let at = start;
  const next = () => (at += STEP_MS);
  const steps: DemoRunStep[] = [];
  let stopped = false;
  let active = false;
  const walk = (nodes: WorkflowNode[]) => {
    for (const node of nodes) {
      if (stopped || active) return;
      if (node.type === "wait" && node.wait.kind === "event") {
        const until = next() + (node.wait.timeout_minutes ?? node.max_days * 1_440) * MINUTE;
        steps.push({ node: node.id, at: iso(at), did: "wait", until: iso(until), event: node.wait.event });
        if (until + TICK_MS > now) return void (active = true); // still waiting now
        at = until + TICK_MS;
        steps.push({ node: node.id, at: iso(at), did: "timeout" });
        walk(node.wait.on_timeout);
        continue;
      }
      // Task 100 fix round 1 (I2): a branch on whether the deal is still in its first stage, as the engine reads it (the run's deal is the
      // one it made, in the first stage, and nobody moved it)
      if (node.type === "if_else") {
        const stageIs = (c: { field: string; op: string; value?: unknown }) =>
          c.field === "deal.first_stage" && c.op === "eq" ? String(c.value) === "true" : fail(`The demo's sample runs do not read the condition ${c.field} ${c.op}`);
        const index = node.branches.findIndex((b) => b.when.any.some((set) => set.all.every(stageIs)));
        steps.push({ node: node.id, at: iso(next()), did: "branch", branch: index >= 0 ? index : "else" });
        walk(index >= 0 ? node.branches[index]!.nodes : node.else);
        continue;
      }
      if (node.type !== "action") return void fail(`The demo's sample runs do not walk a ${node.type} step`);
      let params = node.params as Record<string, unknown>;
      const when = next();
      // Task 30: a text first. A web lead never agreed to texts (the webhook records no consent), so the gate refuses it with NO_CONSENT
      // and its email fallback goes in its place, as the engine does for a demo client
      let textBlocked: string | undefined;
      if (node.kind === "send_sms") {
        const fallback = params.email_fallback as { subject: string; body: string } | undefined;
        if (client.consents.some((x) => x.contact === contact && x.channel === "sms")) fail(`${client.key}: a web lead has a texting consent the walk does not read`);
        // Task 100b: a text with no email fallback is blocked, and its "if it fails" (go on) takes the run to the next step
        if (!fallback) {
          if ((node.on_fail?.mode ?? actionSpec(node.kind)!.defaultOnFail) !== "continue") fail(`${LEAD_TEMPLATE}: the text ${node.id} has no email fallback and does not go on`);
          steps.push({ node: node.id, at: iso(when), did: "blocked", channel: "sms", reason: "NO_CONSENT", then: "continue" });
          continue;
        }
        params = fallback;
        textBlocked = "NO_CONSENT";
      }
      if (node.kind === "internal_notice") steps.push({ node: node.id, at: iso(when), did: "notice", text: render(params.message) });
      else if (node.kind === "create_deal") steps.push({ node: node.id, at: iso(when), did: "deal", name: render(params.name), pipeline: pipeline.key, stage: stage.key });
      else if (node.kind === "add_tag") steps.push({ node: node.id, at: iso(when), did: "tag", tag: String(params.tag) });
      else if (node.kind === "create_task") {
        const due = when + Number(params.due_in_hours ?? 0) * HOUR;
        steps.push({ node: node.id, at: iso(when), did: "task", task: runTask(render(params.title), when, due, now) });
      } else if (node.kind === "send_email" || textBlocked) {
        if ("blocked" in outcome) {
          const spec = actionSpec(node.kind)!;
          const mode = node.on_fail?.mode ?? spec.defaultOnFail;
          if (mode === "stop") {
            steps.push({ node: node.id, at: iso(when), textBlocked, did: "blocked", channel: "email", reason: outcome.blocked, then: "stop" });
            stopped = true;
          } else if (mode === "task") {
            const title = (node.on_fail && "title" in node.on_fail && node.on_fail.title?.trim()) || failureTitle(spec, outcome.blocked, {}, "email");
            steps.push({ node: node.id, at: iso(when), textBlocked, did: "blocked", channel: "email", reason: outcome.blocked, then: "task", task: runTask(title, when, when, now) });
          } else fail(`The demo's sample runs do not follow an on_fail ${mode}`);
        } else {
          const purpose = node.purpose ?? fail(`${LEAD_TEMPLATE}: ${node.id} has no purpose`);
          steps.push({ node: node.id, at: iso(when), textBlocked, did: "message", channel: "email", purpose, subject: render(params.subject), body: render(params.body), status: "demo" });
        }
      } else fail(`The demo's sample runs do not walk a ${node.kind} step`);
    }
  };
  walk(def.nodes);
  return { workflow: LEAD_TEMPLATE, trigger: trigger.id, subject: "contact", contact, deal: null, startedAt: iso(start), status: stopped ? "failed" : active ? "active" : "completed", steps };
}

// Speed to lead starts from "New lead" (lead.received), which only a delivery to a lead webhook queues (EN91). So its sample runs belong to
// the client's web leads (buildClient's `webLeads`, delivered by the seed), oldest first, each at least an hour old: a lead with an email
// address gets its emails recorded "Demo: not sent"; one with only a phone number has them blocked with NO_EMAIL (engine_begin), as a demo
// client's are. Each run is still active at the follow-up wait that gives up after now (Task 100b).
function webLeadRuns(client: DemoClient, pack: PackDefinition, now: number, changes: DemoChange[]): DemoRun[] {
  return client.contacts
    .flatMap((c, i) => (c.delivered ? [i] : []))
    .map((i) => {
      const lead = client.contacts[i]!;
      if (Date.parse(lead.createdAt) > now - HOUR) fail(`${client.key}: a web lead under an hour old has not finished its run`);
      return leadRun(client, pack, i, lead.email === null ? { blocked: "NO_EMAIL" } : { sent: true }, now, changes);
    })
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}

// The stage-checklist workflows' runs: one for each deal whose checklist a workflow added (buildClient, rows marked `checklist`), by the
// template whose trigger watches that deal's pipeline, started just after the deal entered its stage.
function checklistRuns(client: DemoClient, pack: PackDefinition): DemoWorkflowPlan {
  const templates = Object.keys(pack.workflows ?? {}).flatMap((key) => {
    const def = templateOf(pack, key);
    const trigger = def.triggers.find((t) => t.kind === "opportunity.stage_entered");
    const node = def.nodes[0];
    return trigger && node?.type === "action" && node.kind === "add_stage_checklist" ? [{ key, trigger, node: node.id }] : [];
  });
  const byDeal = new Map<number, number[]>();
  client.tasks.forEach((t, i) => {
    if (t.checklist && t.createdAt !== undefined && t.deal !== null) byDeal.set(t.deal, [...(byDeal.get(t.deal) ?? []), i]);
  });
  const runs = [...byDeal].map(([deal, tasks]): DemoRun => {
    const d = client.deals[deal]!;
    const template = templates.find((t) => (t.trigger.params as { pipeline_key?: string }).pipeline_key === d.pipeline) ?? fail(`${client.key}: no checklist workflow for ${d.pipeline}`);
    const madeAt = client.tasks[tasks[0]!]!.createdAt!;
    return {
      workflow: template.key,
      trigger: template.trigger.id,
      subject: "opportunity",
      contact: d.contact,
      deal,
      startedAt: iso(Date.parse(madeAt) - STEP_MS),
      status: "completed",
      steps: [{ node: template.node, at: madeAt, did: "checklist", tasks }],
    };
  });
  return { on: templates.map((t) => t.key).filter((key) => runs.some((run) => run.workflow === key)), webhook: null, changes: [], runs };
}

/**
 * The client's switched-on workflows and their sample runs (docs/demo.md "Workflows"): templates its pack installed, keyed as apply_pack
 * installs them, and only what the real engine does for a demo client (EN89, EN90, EN91). Where Speed to lead is on, the owner first makes
 * the client's lead webhook ("Website form"), and each sample run belongs to a lead delivered to it.
 * - Northside Heating & Air: Speed to lead on, three runs, each still active at the follow-up wait due after now (Task 100b: the owners'
 *   alert in the app, a call task due now, an email, a text, then call tasks and follow-ups over 7 days). Its texts are refused with
 *   NO_CONSENT (a web lead never agreed to texts): the first goes on without one, a later one's email fallback goes. Two leads' emails are
 *   recorded "Demo: not sent". The third lead left no email address, so its emails are blocked with NO_EMAIL (engine_begin), each with the
 *   step's task.
 * - Clearflow Plumbing: Speed to lead on, after the owner changed its first message to stop the workflow when it cannot go out
 *   (version 2). A lead that left only a phone number: the first email is blocked with NO_EMAIL and the run stops, failed, so Agency HQ
 *   shows "Workflow failing".
 * - Trifecta (Demo): both stage-checklist workflows on, one completed run per checklist they added.
 * Nothing else is switched on; the funding client's never are (EN86: funding texts are status-only, and the funding offer policy keeps
 * funding talk out of marketing automations).
 */
export function demoWorkflows(client: DemoClient, now: Date, packs: PackDefinition[]): DemoWorkflowPlan {
  const pack = packs.find((p) => p.key === client.packKey) ?? fail(`No pack ${client.packKey}`);
  const t = now.getTime();
  switch (client.key) {
    case "northside":
      return { on: [LEAD_TEMPLATE], webhook: WEB_LEAD_SOURCE, changes: [], runs: webLeadRuns(client, pack, t, []) };
    case "clearflow": {
      const changes: DemoChange[] = [{ workflow: LEAD_TEMPLATE, node: "n_mail01", onFail: { mode: "stop" } }];
      return { on: [LEAD_TEMPLATE], webhook: WEB_LEAD_SOURCE, changes, runs: webLeadRuns(client, pack, t, changes) };
    }
    case "trifecta":
      return checklistRuns(client, pack);
    default:
      return { on: [], webhook: null, changes: [], runs: [] };
  }
}

/** A workflow folder the demo opens with (Task 97): its name, its parent's name (null: the top) and the template keys filed in it. */
export type DemoFolder = { name: string; parent: string | null; workflows: string[] };

/**
 * The workflow folders each demo client opens with (Task 97, so the demo shows them): the two trade clients get Leads (with a Missed calls
 * subfolder), Appointments and Billing, filed with the shared templates their pack installs; Review request and the daily summary stay in
 * no folder. Parents come before their subfolders. Other clients start with none.
 */
export function demoFolders(client: DemoClient): DemoFolder[] {
  if (client.key !== "northside" && client.key !== "clearflow") return [];
  return [
    { name: "Leads", parent: null, workflows: [LEAD_TEMPLATE] },
    { name: "Missed calls", parent: "Leads", workflows: ["missed_call_text_back"] },
    { name: "Appointments", parent: null, workflows: ["appointment_reminders", "no_show_rebook"] },
    { name: "Billing", parent: null, workflows: ["invoice_chaser", "payment_receipt"] },
  ];
}

// ---------------------------------------------------------------- conversations (Task R4a-1)

/** A text or a call in a demo conversation. `contact`: an index into the client's hand-made contacts. A text `byOwner` was sent by the demo
 *  owner from the inbox (recorded, never sent: "Demo: not sent"); an inbound one came in. `read`: the owner has opened the conversation. */
export type DemoConversationEntry = { contact: number; at: string; read: boolean } & (
  | { kind: "text"; direction: "in" | "out"; body: string }
  | { kind: "call"; answered: boolean; durationSeconds: number | null }
);

/**
 * A demo client's sending rules (Ruling EN284, Task R4a-2 fix round 3): texting approved, as tests/integration/demo.test.ts sets it up, so a
 * demo text meets every gate (consent, Do not disturb, STOP and quiet hours before the registration) and, let through, is recorded "Demo: not
 * sent" like a demo email. A status-only client (funding) texts through GoHighLevel, the only provider gate 2a lets it use; its texts stay
 * status updates (no offer by text). Nothing is connected: the Connections page still shows no account.
 */
export function demoSendingRules(client: Pick<DemoClient, "packKey">) {
  const provider = isStatusOnly(client.packKey) ? "ghl" : "twilio";
  return { sms_provider: provider, a2p_status: "approved", a2p_provider: provider } as const;
}

/**
 * The Conversations inbox the demo opens with (Task R4a-1): Northside's customers texting and calling back, three unread (a question waiting
 * since this morning, a reply to the owner's booking text, a missed call) and two already read (a thank-you the owner answered, an answered
 * call). Two of the five are the owner's own contacts, so Mine is not empty. Contacts with a phone, made at least three days before now, so
 * every entry comes after the contact. Other clients start with none.
 */
export function demoConversations(client: DemoClient, now: Date): DemoConversationEntry[] {
  if (client.key !== "northside") return [];
  const t = now.getTime();
  const ready = client.contacts
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !c.delivered && c.phone !== null && !c.tags.includes("do_not_contact") && Date.parse(c.createdAt) <= t - 3 * DAY)
    .sort((a, b) => Date.parse(b.c.createdAt) - Date.parse(a.c.createdAt));
  const mine = ready.filter(({ c }) => c.mine);
  const theirs = ready.filter(({ c }) => !c.mine);
  const [a, c, e] = theirs;
  const [b, d] = mine;
  if (!a || !b || !c || !d || !e) return fail(`${client.name}: not enough contacts with a phone for the demo conversations`);
  const ago = (minutes: number) => iso(Math.round((t - minutes * 60_000) / 1000) * 1000);
  return [
    { contact: e.i, at: ago(2 * 24 * 60), read: true, kind: "call", answered: true, durationSeconds: 260 },
    { contact: d.i, at: ago(27 * 60), read: true, kind: "text", direction: "in", body: "Thanks again, the AC is running great now." },
    { contact: d.i, at: ago(24 * 60), read: true, kind: "text", direction: "out", body: `Glad to hear it, ${d.c.firstName}. Call or text us any time.` },
    {
      contact: b.i,
      at: ago(190),
      read: false,
      kind: "text",
      direction: "out",
      body: `Hi ${b.c.firstName}, this is ${client.name.replace(" (Demo)", "")}. Your visit is booked for Thursday between 8 and 10 am. Reply here if that time does not work.`,
    },
    { contact: b.i, at: ago(120), read: false, kind: "text", direction: "in", body: "Thursday works. Should I clear some space around the unit?" },
    { contact: c.i, at: ago(50), read: false, kind: "call", answered: false, durationSeconds: null },
    { contact: a.i, at: ago(25), read: false, kind: "text", direction: "in", body: "Hi, is anyone free to look at my furnace today? It bangs loudly every time it kicks on." },
  ];
}

// ---------------------------------------------------------------- the vault's placeholder documents (Funding Tasks 6 to 8)

/** A one-page PDF that reads "Demo placeholder": every demo vault document is this file. Its cross-reference table gives each object's
 *  byte offset, as the format asks. */
export function placeholderPdf(): Uint8Array {
  const text = "BT /F1 24 Tf 72 720 Td (Demo placeholder) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** The placeholder sealed with its document's data key under that row's context (ruling FR19: the row's id and class), as the vault
 *  panel seals an upload: it opens only on that row. */
export const sealPlaceholder = (dataKey: Uint8Array, documentId: number, cls: VaultClass): Promise<Uint8Array> =>
  seal(dataKey, placeholderPdf(), documentContext(documentId, cls));

export const KEK_MISSING = "Set VAULT_KEK_V1 in .env.local to seed vault documents";

/** The local key-encryption key from VAULT_KEK_V1's value (base64, 32 bytes); otherwise the seed stops with KEK_MISSING, which never
 *  carries the value. */
export function demoKek(raw: string | undefined): Uint8Array {
  let key: Uint8Array | null = null;
  try {
    key = raw ? fromBase64(raw) : null;
  } catch {
    key = null; // not base64
  }
  if (key?.length !== 32) throw new Error(KEK_MISSING);
  return key;
}

// ---------------------------------------------------------------- calendars (Task R5a-1)

/** One person of Northside's booking team: a staff member with no sign-in, assigned to Northside, booking on a week of their own. */
export type DemoCalendarPerson = { email: string; name: string; saturday: boolean };
export type DemoCalendar = { name: string; slug: string; type: "personal" | "round_robin"; service: string; people: number[]; durationMin: number; color: "blue" | "violet" | "green" };
export type DemoAppointment = { calendar: number; person: number; contact: number; startsAt: string; endsAt: string; status: "booked" | "confirmed"; notes: string | null };
export type DemoCalendarPlan = {
  people: DemoCalendarPerson[];
  prices: Record<string, number | null>; // the HVAC pack's services: example prices in cents (the pack ships none), null is free
  ownServices: { name: string; durationMin: number; priceCents: number }[]; // services the client made itself (the mockups' Emergency call)
  calendars: DemoCalendar[];
  appointments: DemoAppointment[];
  group: { name: string; slug: string; description: string; calendars: number[] }; // Task R5c-1: one link for the three calendars
};

const CALENDAR_PEOPLE: DemoCalendarPerson[] = [
  { email: "marcus.bell@trifecta.test", name: "Marcus Bell", saturday: true },
  { email: "dana.reyes@trifecta.test", name: "Dana Reyes", saturday: false },
  { email: "luis.ortega@trifecta.test", name: "Luis Ortega", saturday: true },
];
/** Every email the calendars demo signs up, so a reset can remove them first. */
export const DEMO_CALENDAR_EMAILS: readonly string[] = CALENDAR_PEOPLE.map((p) => p.email);

// Who works when (each person's week, in the client's zone): weekdays 8 to 5, and Saturday 9 to 1 for those who work it.
export const DEMO_WEEK = { weekdays: { opens: "08:00", closes: "17:00" }, saturday: { opens: "09:00", closes: "13:00" } } as const;

// The visits of the mockups' week (design/mocks/r5/calendar-week.html), repeated over the next two weeks: [calendar, person, local time].
const VISITS: [number, number, string][] = [
  [0, 0, "08:00"], [1, 1, "10:00"], [2, 2, "13:00"], [0, 2, "09:00"], [1, 1, "14:00"], [0, 0, "11:00"],
];

/**
 * Northside's calendars (the R5 mockups): Marcus, Dana and Luis; "Diagnostic visit" (round robin, Marcus and Luis), "Install estimate"
 * (Dana) and "Maintenance" (Luis) on the HVAC pack's services, with example prices, plus the client's own "Emergency call"; and 12 visits over the next two weeks' weekdays, the
 * first four confirmed, each with a contact who has a phone. Other clients have none (null).
 */
export function demoCalendars(client: DemoClient, now: Date): DemoCalendarPlan | null {
  if (client.key !== "northside") return null;
  const today = localDate(now, client.timezone);
  const weekdays = Array.from({ length: 14 }, (_, i) => addDays(today, i + 1)).filter((d) => ![0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()));
  const contacts = client.contacts.flatMap((c, i) => (c.phone && !c.delivered ? [i] : []));
  if (contacts.length < 12) throw new Error(`${client.name}: the calendars need 12 contacts with a phone`);
  const calendars: DemoCalendar[] = [
    { name: "Diagnostic visit", slug: "diagnostic-visit", type: "round_robin", service: "Diagnostic visit", people: [0, 2], durationMin: 60, color: "blue" },
    { name: "Install estimate", slug: "install-estimate", type: "personal", service: "Install estimate", people: [1], durationMin: 45, color: "violet" },
    { name: "Maintenance", slug: "maintenance", type: "personal", service: "Maintenance tune-up", people: [2], durationMin: 90, color: "green" },
  ];
  const appointments = Array.from({ length: 12 }, (_, k): DemoAppointment => {
    const [calendar, person, time] = VISITS[k % VISITS.length]!;
    const day = weekdays[Math.floor((k * weekdays.length) / 12)]!;
    const startsAt = wallClockToIso(`${day}T${time}`, client.timezone) ?? fail(`no ${time} on ${day}`);
    return {
      calendar, person, contact: contacts[k]!, startsAt,
      endsAt: new Date(Date.parse(startsAt) + calendars[calendar]!.durationMin * 60_000).toISOString(),
      status: k < 4 ? "confirmed" : "booked",
      notes: k === 0 ? "Upstairs unit blows warm air since Sunday. Use the side gate; dog in the yard." : null,
    };
  });
  return {
    people: CALENDAR_PEOPLE,
    prices: { "Diagnostic visit": 8900, "Maintenance tune-up": 12900, "Install estimate": null },
    ownServices: [{ name: "Emergency call", durationMin: 60, priceCents: 14900 }],
    calendars,
    appointments,
    group: { name: "Book with Northside", slug: "book", description: "Pick a visit, then a time that suits you.", calendars: [0, 1, 2] },
  };
}

// ---------------------------------------------------------------- the demo prospect's audit (Audit Task 16; refresh G6)

export type DemoAuditEvidence = {
  check_key: CheckKey; kind: "page" | "pages_read" | "person"; url: string | null; pages: string[] | null; quote: string | null; note: string | null;
  captured_at: string; screenshot: boolean; // a person's screenshot: the seed stores the demo's placeholder picture for it
};
export type DemoAuditFinding = {
  check_key: CheckKey; key: string; kind: DraftFinding["kind"]; severity: number; sentence: string; values: Json; tool: Json | null;
  evidence: number[]; // indexes into `evidence`
  measured_at: string;
  origin: "automatic" | "person"; // the worker's or a person's (contract v2, Task R6a-3)
};
export type DemoAuditPlan = {
  company: { name: string; domain: string };
  contact: { firstName: string; lastName: string; email: string; phone: string };
  deal: { name: string; pipeline: string; stage: string; valueCents: number; custom: Record<string, unknown>; createdAt: string };
  audit: { url: string; city: string; placeId: string; packKey: string; startedAt: string };
  checks: { key: CheckKey; status: "done" | "skipped" | "person"; reason: string | null; result: Record<string, Json> }[];
  evidence: DemoAuditEvidence[];
  findings: DemoAuditFinding[];
  tests: { channel: "call"; toNumber: string; placedAt: string; outsideHours: boolean; outcome: string; answerSeconds: number | null; checkedUntil: string | null; note: string; evidence: number }[];
  observations: { check_key: "reviews"; field: string; value: Json; seen_at: string; evidence: number }[];
};

/**
 * Trifecta (Demo)'s prospect "Lumen Aesthetics (Demo)", a fictional med spa (scripts/demo-audit.json): its company, a contact and a deal at
 * Discovery held, and an audit as the worker and a person would have left it for review, with no service called. The site checks run the
 * real rules on the fixture's three pages (two tools seen: a CRM script and a chat widget); the speed test and the assistant answers read
 * "not set up" (demo agencies never call them); a Google listing is chosen but never read (demo agencies get no Google data); a person
 * logged two test calls (one rang out and was not called back, one was answered), one with a placeholder screenshot, and the Google
 * reviews; the ads check waits on a person. The seed freezes the report from these rows (buildAuditReport) and saves a proposal draft that
 * uses it. Other clients have none (null).
 */
export function demoAudit(client: DemoClient, now: Date): DemoAuditPlan | null {
  return client.key === "trifecta" ? auditPlan(AUDIT_FIXTURE, "med-spa", "Med spa", client, now) : null;
}

/**
 * Task AR-6 (ai-readiness-spec.md revision 2.1, §16, §18): Trifecta (Demo)'s fictional Florida HVAC prospect "Quillwhistle Air & Heat
 * (Demo)" (scripts/demo-audit-hvac.json), its audit built as demoAudit's is, and the owner interview a person finished on a call. The seed
 * saves the interview through the save definer as the demo owner and freezes the report with Show hours and money back on and no evidence
 * page. The answers give page 2 every section (tests/unit/scripts/demo-data.test.ts):
 *  * Before we start: six setup fixes (a personal cell, the privacy policy page 1 found missing, paper records, no list export, no written
 *    prices, no one to hand calls to), so four print with the overflow line;
 *  * the three windows: call backs and quotes from templates (first 30 days), new leads with its forms (days 31-60), the cash numbers after
 *    the accounting connection and, while the receptionist is not built, answering calls (days 61-90);
 *  * the groundwork: bookkeeping waits for a named approver (M2), so it is the plan's last line, inside the cap of 6.
 * The hours add up to less than the total office hours (W1 passes), and the wage gives the money line its own rate. Other clients have none.
 */
export type DemoReadinessPlan = DemoAuditPlan & { interview: { how: (typeof HOW)[number]; answers: InterviewAnswers } };
const DEMO_INTERVIEW: DemoReadinessPlan["interview"] = {
  how: "phone",
  answers: {
    office_hours_week: 30,
    wage: 22,
    tasks: ["answering", "call_backs", "new_leads", "quotes", "bookkeeping", "money_reports"],
    hours_answering: 8, hours_call_backs: 3, hours_new_leads: 3, hours_quotes: 4, hours_bookkeeping: 5, hours_money_reports: 2,
    first_task: "call_backs",
    business_line: "personal_cell",
    customer_records: "paper",
    accounting: "quickbooks_online",
    list_export: "no",
    price_list: "no",
    handover_person: "no",
    approver: "nobody_yet",
    accountant: "yes",
    kickoff: "yes",
    goal: "money",
  },
};
export function demoReadiness(client: DemoClient, now: Date): DemoReadinessPlan | null {
  return client.key === "trifecta" ? { ...auditPlan(HVAC_AUDIT_FIXTURE, "hvac", "HVAC", client, now), interview: DEMO_INTERVIEW } : null;
}

// A demo audit from its fixture, for the client's account: see demoAudit.
function auditPlan(f: typeof AUDIT_FIXTURE, packKey: string, industry: string, client: DemoClient, now: Date): DemoAuditPlan {
  const zone = client.timezone;
  const today = localDate(now, zone);
  const at = (daysAgo: number, time: string) => wallClockToIso(`${addDays(today, -daysAgo)}T${time}`, zone) ?? fail(`no ${time} ${daysAgo} days ago`);
  const startedAt = at(f.daysAgo, "09:00");
  const read = new Date(Date.parse(startedAt) + 60_000).toISOString(); // the site read, a minute after the start
  const pages = f.pages.map((p) => parsePage(p.url, p.html));
  const site = siteFindings({
    pages, partial: [], capturedAt: read, detections: detect(pages, []), pack: INDUSTRY_AUDITS[packKey] ?? null,
    https: { used: true, certificate_ok: true, redirects_to_https: true, hsts: true }, googlebotBlocked: false, zone,
  });

  // the worker's rows: each piece of evidence once (server.ts toRows), a page by its address (its HTML is never kept)
  const evidence: DemoAuditEvidence[] = [];
  const index = new Map<string, number>();
  const saved = (check: CheckKey, e: DraftEvidence): number => {
    const row: DemoAuditEvidence =
      e.kind === "page" ? { check_key: check, kind: "page", url: e.url, pages: null, quote: e.quote ?? null, note: null, captured_at: e.captured_at, screenshot: false }
      : e.kind === "pages_read" ? { check_key: check, kind: "pages_read", url: null, pages: e.pages, quote: null, note: null, captured_at: e.captured_at, screenshot: false }
      : fail(`the demo site gave ${e.kind} evidence`);
    const key = JSON.stringify(row);
    if (!index.has(key)) index.set(key, evidence.push(row) - 1);
    return index.get(key)!;
  };
  const findings: DemoAuditFinding[] = site.map((d: DraftFinding) => ({
    check_key: d.check_key, key: d.key, kind: d.kind, severity: d.severity, sentence: d.sentence, values: d.values as unknown as Json,
    tool: d.tool ? ({ ...d.tool } as unknown as Json) : null, evidence: d.evidence.map((e) => saved(d.check_key, e)), measured_at: d.evidence[0]?.captured_at ?? read,
    origin: "automatic",
  }));

  // what a person logged from an ordinary phone and on the public Google listing: a person evidence row each, as the functions store them
  const person = (check: CheckKey, capturedAt: string, note: string, screenshot = false) =>
    evidence.push({ check_key: check, kind: "person", url: null, pages: null, quote: null, note, captured_at: capturedAt, screenshot }) - 1;
  const tests = f.tests.map((t) => {
    const placedAt = at(t.daysAgo, t.time);
    // a missed call is checked for a call back (CALLBACK_WINDOW_HOURS, 48 hours): here 50 hours after it
    const checkedUntil = t.outcome === "answered_live" ? null : new Date(Date.parse(placedAt) + 50 * 3_600_000).toISOString();
    const note = t.screenshot ? `${t.note} Demo placeholder: the screenshot is a sample picture, not a real call log.` : t.note;
    return {
      channel: "call" as const, toNumber: f.contact.phone, placedAt, outsideHours: t.outsideHours, outcome: t.outcome, answerSeconds: t.answerSeconds, checkedUntil, note,
      evidence: person("response", placedAt, note, t.screenshot),
    };
  });
  const seenAt = at(f.reviews.daysAgo, "16:30");
  const reviewsEvidence = person("reviews", seenAt, "Seen on the public Google listing.");
  const seen: [string, Json][] = [["rating", f.reviews.rating], ["review_count", f.reviews.review_count], ["replies_in_newest_10", f.reviews.replies_in_newest_10],
    ["newest_review_on", addDays(today, -f.reviews.newestReviewDaysAgo)]];
  const observations = seen.map(([field, value]) => ({ check_key: "reviews" as const, field, value, seen_at: seenAt, evidence: reviewsEvidence }));
  const testRows: TestRow[] = tests.map((t, i) => ({
    id: i + 1, channel: t.channel, placed_at: t.placedAt, outside_hours: t.outsideHours, outcome: t.outcome, answer_seconds: t.answerSeconds, reply_at: null,
    checked_until: t.checkedUntil, evidence_id: t.evidence,
  }));
  const observationRows: ObservationRow[] = observations.map((o) => ({ check_key: o.check_key, field: o.field, value: o.value, seen_at: o.seen_at, evidence_id: o.evidence }));
  for (const check of ["response", "reviews"] as const) {
    for (const p of personFindings(check, { tests: testRows, observations: observationRows }, now, zone)) {
      findings.push({ check_key: p.check_key, key: p.key, kind: p.kind, severity: p.severity, sentence: p.sentence, values: p.values as unknown as Json, tool: null, evidence: p.evidence_ids, measured_at: p.measured_at, origin: "person" });
    }
  }

  const check = (key: CheckKey): DemoAuditPlan["checks"][number] => {
    if (key === "speed" || key === "answers") return { key, status: "skipped", reason: "DEMO", result: {} }; // "Demo prospects call no outside service" (review M-7)
    if (key === "ads") return { key, status: "person", reason: null, result: {} };
    const result: Record<string, Json> = key === "search" ? { read: f.pages.map((p) => ({ url: p.url, status: 200, code: null })), phones: [f.contact.phone] }
      : key === "booking" ? { texting: false } : key === "social" ? { profiles: [] } : {};
    return { key, status: "done", reason: null, result };
  };
  return {
    company: f.company,
    contact: f.contact,
    deal: { name: f.deal.name, pipeline: f.deal.pipeline, stage: f.deal.stage, valueCents: Math.round(GROWTH * 100), custom: { industry }, createdAt: at(f.daysAgo + 2, "11:00") },
    audit: { url: f.url, city: f.city, placeId: f.placeId, packKey, startedAt },
    checks: CHECK_KEYS.map(check),
    evidence,
    findings,
    tests,
    observations,
  };
}

// ---------------------------------------------------------------- the demo prospecting run (Task R6a-7)

export type DemoProspectLead = {
  name: string; domain: string; trade: "hvac" | "plumbing"; city: string; phone: string; foundHoursAgo: number;
  state: "ready" | "approved" | "check" | "skipped";
  hook?: "only_phone" | "no_booking"; // a finished lead's strength-3 hook (its light check's findings)
  reason?: "no_site" | "dead_site" | "no_address" | "notice" | "below_tier"; // why a skipped one didn't make it
  licence?: { number: string; expires: string };
};
export type DemoProspectingPlan = {
  run: { name: string; areas: { key: string; name: string; state: string }[]; weeklyTarget: number; createdAt: string };
  leads: DemoProspectLead[];
  today: string; // the account's day the counts are of
  sender: { firstName: string; name: string }; // the fictional sender the demo's first emails are written for
  postalAddress: string;
  // Task R6e-1: the month's costs an owner entered (Results labels them Entered): the spec's outreach workspace seats, domains and seed inboxes
  costs: { seatsCents: number; domainsCents: number; seedsCents: number };
};

/**
 * Trifecta (Demo)'s fictional prospecting run (docs/demo.md "Prospecting"): Tampa Bay HVAC and plumbing, running, with the day the finder
 * would have left: five finished leads (four waiting in Ready to approve with their first email, one approved), one site in Check these and
 * six that didn't make it, each with its reason. Every business, phone (555-01xx), domain (.example) and licence number is made up. The seed
 * writes the rows a pipeline day writes (no open map data is imported, no site is read, no model is called) and each first email through the
 * real checks (runChecks) with the demo's Fact check, as a demo agency's drafts are. Other clients have none (null).
 */
export function demoProspecting(client: DemoClient, now: Date): DemoProspectingPlan | null {
  if (client.key !== "trifecta") return null;
  const today = localDate(now, client.timezone);
  return {
    run: {
      name: "Tampa Bay HVAC and plumbing",
      areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }, { key: "sarasota-county-fl", name: "Sarasota County", state: "FL" }],
      weeklyTarget: 36,
      createdAt: new Date(now.getTime() - 9 * 86_400_000).toISOString(),
    },
    today,
    sender: { firstName: "Jordan", name: "Jordan Hale" },
    postalAddress: "PO Box 2210, Tampa, FL 33601",
    costs: { seatsCents: 2800, domainsCents: 300, seedsCents: 900 },
    leads: [
      { name: "Kestrel Air & Heat (Demo)", domain: "kestrelair.example", trade: "hvac", city: "Brandon", phone: "+18135550142", foundHoursAgo: 2, state: "ready", hook: "only_phone",
        licence: { number: "CAC1820417", expires: "2028-08-31" } },
      { name: "Osprey Ridge Mechanical (Demo)", domain: "ospreyridge.example", trade: "hvac", city: "Riverview", phone: "+18135550161", foundHoursAgo: 2, state: "ready", hook: "only_phone" },
      { name: "Pelican Point Plumbing (Demo)", domain: "pelicanpoint.example", trade: "plumbing", city: "St. Petersburg", phone: "+17275550173", foundHoursAgo: 3, state: "ready", hook: "no_booking" },
      { name: "Marlowe Cooling Co. (Demo)", domain: "marlowecooling.example", trade: "hvac", city: "Plant City", phone: "+18135550184", foundHoursAgo: 3, state: "ready", hook: "no_booking" },
      { name: "Sawgrass Comfort Systems (Demo)", domain: "sawgrasscomfort.example", trade: "hvac", city: "Tampa", phone: "+18135550195", foundHoursAgo: 26, state: "approved", hook: "no_booking" },
      { name: "Redfern Rooter & Drain (Demo)", domain: "redfern-rooter-drain.example", trade: "plumbing", city: "Lutz", phone: "+18135550106", foundHoursAgo: 2, state: "check" },
      { name: "Gulfview AC Repair (Demo)", domain: "gulfviewac.example", trade: "hvac", city: "Clearwater", phone: "+17275550117", foundHoursAgo: 2, state: "skipped", reason: "no_site" },
      { name: "Bay Area Drain Pros (Demo)", domain: "bayareadrain.example", trade: "plumbing", city: "Largo", phone: "+17275550128", foundHoursAgo: 2, state: "skipped", reason: "no_site" },
      { name: "Summit Cooling (Demo)", domain: "summitcooling.example", trade: "hvac", city: "Tampa", phone: "+18135550139", foundHoursAgo: 2, state: "skipped", reason: "dead_site" },
      { name: "Seminole Heights Plumbing (Demo)", domain: "seminoleheights.example", trade: "plumbing", city: "Tampa", phone: "+18135550140", foundHoursAgo: 2, state: "skipped", reason: "no_address" },
      { name: "Bayshore Climate (Demo)", domain: "bayshoreclimate.example", trade: "hvac", city: "Tampa", phone: "+18135550151", foundHoursAgo: 2, state: "skipped", reason: "notice" },
      { name: "Backflow Bros (Demo)", domain: "backflowbros.example", trade: "plumbing", city: "Brandon", phone: "+18135550162", foundHoursAgo: 2, state: "skipped", reason: "below_tier" },
    ],
  };
}
