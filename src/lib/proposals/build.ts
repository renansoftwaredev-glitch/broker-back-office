import type { AuditForProposal } from "@/lib/business-audit/for-proposal";
import { ROI_UNITS } from "@/lib/packs/schema";
import { addDays } from "@/lib/time";
import { BASIS_WORDS, CATALOG_CHECKED, catalogStale, type CatalogRow } from "./catalog";
import { parseFigure, type ProposalDraft, type RoiPack } from "./draft";
import {
  afterTrifecta,
  computeEstimate,
  dollarsToCents,
  estimateShown,
  floorTo100,
  optionPrices,
  pct,
  planGroups,
  resolveInputs,
  showValue,
  softwareSection,
  timeGivenBack,
  usd,
  whySource,
  type Cite,
  type Estimate,
  type Kind,
  type Labelled,
  type OptionGroup,
  type OptionPrices,
  type Range,
  type SoftwareRow,
  type SourceRef,
} from "./figures";
import { isLive, MODULE_KEYS, moduleStatusText, TEXT_BACK, TEXT_BACK_CLEARED, TEXT_BACK_MESSAGE, type ModuleKey, type ModuleRegistry } from "./modules";
import { DEFAULT_OFFER, offerReady, PLAN_KEYS, type AgencyOffer, type OfferPlan, type PlanKey } from "./offer";
import { TEXTING_WAIT } from "./texting";

// The proposal snapshot (spec §4, §5, §6, §10). Pure, so the editor preview and the server send build the same thing. The snapshot holds
// only what the prospect may see: never the typed figures, the resolved inputs (they hold a hidden wage, PG3) or the pack's AI scripts.

export const SECTION_TITLES = {
  needs: "What you need and why",
  money: "Money you could recover (estimate)",
  software: "Software you can stop paying for",
  time: "Time given back",
  options: "Your options",
  guarantee: "Guarantee",
  next: "Next steps",
  sources: "Sources",
} as const;
// PG2b: a section that renders only when filled, between Time given back and Your options.
export const PROOF_TITLE = "See it working";
// Audit Task 14 (spec §10.4): a section that renders only when the snapshot has it, first.
export const FOUND_TITLE = "What we found";
export const PLANNED_HEADING = "When these ship (not counted)";
export const NOT_PROMISED =
  "We do not promise a number of jobs, revenue or return on this fee. Those depend on your prices, your team and your market. The figures in section 2 are estimates from your numbers and industry benchmarks, and we label them that way.";
// Audit Task 14: "What we found" leads, so the money section is 03.
export const NOT_PROMISED_AFTER_FOUND = NOT_PROMISED.replace("section 2", "section 3");
// The draft names an audit that no longer reads (deleted, or not this deal's business): the proposal goes without "What we found".
export const AUDIT_GONE = 'The audit findings this draft uses can no longer be read, so "What we found" is left out. Use the audit findings again, or stop using them.';
export const NO_GUARANTEE_YET = "No operating guarantee is offered yet, because the services it measures are not live.";
export const NO_SOFTWARE = "No current software was listed.";
export const NO_TIME = "Time given back needs your team's hours.";
// The view's words for a figure the proposal does not count: the At a glance cells, and Time given back when it is left out (AR-5 I1).
export const NOT_COUNTED = "Not counted yet";
// AR-5 (ai-readiness-spec.md revision 2.1 §10.3 cases 2 and 3): the audit the draft uses has a readiness part, so Time given back is left out
export const TIME_HOURS_HIDDEN = "The audit's hours back were not shown, so Time given back is left out.";
export const TIME_WITH_ROLE_PRICES = "Time given back from the owner interview comes with the role prices; page 2 of the audit report shows it.";
export const DEAD_LINK_MESSAGE = "This proposal link is no longer active. Ask the person who sent it for a new one.";

const TEST_KIND = "test calls we placed";
// Audit Task 14 (spec §10.3): a gap a reviewed audit observed, cited to the source its frozen report printed.
const OBSERVED_KIND = "what we observed";

export type ModuleStatus = { key: ModuleKey; name: string; status: "live" | "planned"; delivered_on: "trifecta" | "managed_stack" | null; roadmap: string };
// PG17: live within `live_within_days` of signing, which holds for any signing day; `live_by` is the send day plus those days, the date for
// a prospect who signs on the day it was sent (PG17b). Optional because a frozen snapshot sent before PG17 has only `live_by`.
export type PlanOption = {
  key: PlanKey;
  label: "Option A" | "Option B";
  name: string;
  usage: string;
  term: string;
  groups: OptionGroup[];
  prices: OptionPrices;
  live_within_days?: number;
  live_by: string;
  live_by_note: string | null;
};
// Task 25 (EF46): "pay" is the setup fee's payment link (Trifecta's Stripe account), made by the send when asked; card details stay on Stripe.
// link_id (Task 26): the Payment Link's id, so a payment is matched to the version that offered it and a newer version can turn it off.
export type Action = { kind: "book_call"; label: string; url: string } | { kind: "reply"; label: string; mailto: string } | { kind: "pay"; label: string; url: string; link_id?: string };
export type ProposalContent = {
  v: 1;
  number: number;
  // Audit Task 14 (spec §10.3): the reviewed audit's gaps the draft chose, each citing what we observed; the first numbered section. Absent
  // from every snapshot made without an audit, so those read as before.
  found?: { checked_on: string; items: { sentence: string; source: number }[] } | null;
  mode: "proposal" | "breakdown";
  prepared_for: { person: string; business: string };
  prepared_by: string;
  date: string;
  locations: number;
  pack: { key: string; name: string; version: number };
  catalog_checked: string;
  modules: ModuleStatus[];
  headline: { money: Range | null; hours: Range | null; software: Labelled | null };
  // PG16: `why` is null unless its evidence is verified (V) or is the prospect's own figure (`why_business`, shown as "Your figure"), so
  // unverified research never reaches the prospect. A version stored before `why_business` existed has no such key.
  needs: { key: string; need: string; module: string; status: string; why: string | null; source: number | null; why_business?: true }[];
  money: { counted: Estimate[]; planned: Estimate[]; one_time: Estimate[]; total: Range | null; gross_profit: Range | null; break_even: { text: string; jobs: Labelled } | null };
  software: { rows: SoftwareRow[]; today: Labelled; stop: Labelled; stays: Labelled; after: { option: "Option A" | "Option B"; after: Labelled; sentence: string }[] } | null;
  time: { key: string; label: string; estimate: Range; cap: Labelled | null; hours: Range; cost: Range | null; wage: Range | null; capped: boolean; planned: boolean } | null;
  // AR-5 fix round 1 (I1): set only when the audit the draft uses has a readiness part and the pack has a time estimate (§10.3 cases 2 and 3),
  // so the view reads NOT_COUNTED under Time given back instead of NO_TIME. Absent from every other snapshot, which reads as before.
  time_left_out?: true;
  proof: { demo_url: string | null; test: { date: string; placed: Labelled; answered: Labelled; unanswered: Labelled; recording_url: string | null } | null } | null;
  // `recommended`: the plan the offer marks as recommended (PG18, PG20), written even when it is neither option, so the view tells "marked,
  // not shown" (no badge) from "none" (Option A). Absent from snapshots sent before the mark: they keep Option A (PG15).
  options: { a: PlanOption; b: PlanOption; annual_discount_bp: number; recommended?: PlanKey } | null;
  guarantee: { metrics: string[]; refund: string | null; not_promised: string } | null;
  next_steps: { text: string[]; actions: Action[] };
  note: string | null;
  sources: SourceRef[];
  // PG2a: the pack's inputs the prospect may move on the public page, in pack order (Task 13).
  what_if_keys: string[];
  // PG2c: the counted base case, kept for the reporting project (#6). Not shown.
  proposal_targets: { money: { key: string; need: string; base_cents: number }[]; money_total_base_cents: number | null; hours_base: number | null };
};
// `payUrl`: the setup fee's payment link when the send made one (Task 25); a proposal with options then offers it first.
// `audit`: the reviewed audit `draft.audit` names, read through row-level security by the caller (null when it does not read).
export type BuildInput = {
  number: number; draft: ProposalDraft; pack: RoiPack | null; offer: AgencyOffer | null; agencyName: string; catalog: readonly CatalogRow[]; modules: ModuleRegistry; today: string;
  payUrl?: string | null; payLinkId?: string | null; audit?: AuditForProposal | null;
};
export type BuildResult = { content: ProposalContent | null; warnings: string[]; blockers: string[]; figureErrors: Record<string, string> };

const mapRange = (r: Range, f: (l: Labelled, c: "conservative" | "base") => Labelled): Range => ({ conservative: f(r.conservative, "conservative"), base: f(r.base, "base") });
// PG5b: a figure that rests on an assumption reads "Assumption", keeping its formula as the footnote. PG5: it drops any source, so an
// assumption is never cited.
const assumed = (l: Labelled, yes: boolean): Labelled =>
  yes ? { value: l.value, unit: l.unit, kind: "assumption", ...(l.formula === undefined ? {} : { formula: l.formula }) } : l;
const computed = (value: number, unit: Labelled["unit"], formula: string, kind: Kind = "computed"): Labelled => ({ value, unit, kind, formula });

// Every `source` number in reading order (key order), renumbered into one Sources list with one entry per link (by name when there is
// no link). Returns a fresh copy, so no Labelled is shared between rows and none is renumbered twice.
function renumber<T>(node: T, at: (provisional: number) => number): T {
  if (Array.isArray(node)) return node.map((x) => renumber(x, at)) as T;
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, k === "source" && typeof v === "number" ? at(v) : renumber(v, at)])) as T;
}

// The estimates a proposal can show: every money estimate and the first time estimate only. The editor offers switches for these alone.
export const renderedEstimates = <T extends { section: "money" | "time" }>(estimates: readonly T[]): T[] => {
  const firstTime = estimates.find((e) => e.section === "time");
  return estimates.filter((e) => e.section !== "time" || e === firstTime);
};

function* leaves(node: unknown): Generator<string> {
  if (typeof node === "string") yield node;
  else if (node !== null && typeof node === "object") for (const v of Object.values(node)) yield* leaves(v);
}

// One plan as a proposal option (PG1, PG17): its lines on live modules only, priced for `locations`. The send and the preview on Plans and
// prices both use it.
export function planOption(
  plan: OfferPlan,
  key: PlanKey,
  label: PlanOption["label"],
  at: { locations: number; discountBp: number; onboardingDays: number; today: string },
  modules: ModuleRegistry,
): PlanOption {
  return {
    key, label, name: plan.name, usage: plan.usage, term: plan.term, groups: planGroups(plan, modules).groups,
    // An unpriced fee counts as 0 here (the preview only: "Set your plan prices first" stops the send).
    prices: optionPrices(plan, at.locations, at.discountBp),
    // `today` is the client's local day (the send day), so the date is in the client's time zone.
    live_within_days: at.onboardingDays,
    live_by: addDays(at.today, at.onboardingDays),
    live_by_note: isLive(modules, ["inbox"]) ? TEXTING_WAIT : null,
  };
}

export function buildProposal({ number, draft, pack, offer, agencyName, catalog, modules, today, payUrl, payLinkId, audit = null }: BuildInput): BuildResult {
  const mode = draft.include_options ? "proposal" : "breakdown";
  const proposal = mode === "proposal";
  const { plans, guarantee: promise, terms, annual_discount_bp } = offer ?? DEFAULT_OFFER;
  const warnings: string[] = [];
  const figureErrors: Record<string, string> = {};
  const blockers: string[] = [];
  if (!pack) blockers.push("Choose an industry with an ROI block.");
  if (draft.prepared_for.business.trim() === "") blockers.push("Enter the business name.");
  // Decision 1 stops unpriced options; a breakdown shows no prices, so it sends without them (PG0, F7).
  if (proposal && !offerReady(offer, draft.option_a)) blockers.push("Set your plan prices first");
  if (proposal && (terms.booking_url === "" || terms.reply_email === "")) blockers.push("Set the booking link and reply email on Plans and prices first.");
  if (!proposal && terms.booking_url === "") blockers.push("Set the booking link on Plans and prices first.");
  if (!pack) return { content: null, warnings, blockers, figureErrors };

  // Provisional citation numbers; `renumber` below keeps only what is shown, in reading order.
  const refs: SourceRef[] = [];
  const cite: Cite = (ref) => refs.push(ref);
  const { roi } = pack;
  // 0. What we found (Audit Task 14): the chosen gaps of the audit the draft names, in the report's order, each citing its observed source.
  // A gap number the audit does not have is dropped; an audit that no longer reads leaves the section out, with a warning.
  let found: ProposalContent["found"] = null;
  if (draft.audit) {
    const chosen = new Set(draft.audit.found);
    const items = audit?.id === draft.audit.id ? audit.findings.filter((f) => chosen.has(f.id)) : [];
    if (audit?.id !== draft.audit.id) warnings.push(AUDIT_GONE);
    else if (items.length > 0) found = { checked_on: audit.checked_on, items: items.map((f) => ({ sentence: f.sentence, source: cite({ ...f.source, kind: OBSERVED_KIND }) })) };
  }
  // AR-5 (§10.3, I4): with a readiness part in the audit the draft uses, no time section (so no headline hours), with the warning of its
  // switch: the pack's office-hours assumption never stands in for the owner's own task hours, and the readiness hours come with the role
  // prices (Q5's spec). With no audit, or one with no readiness part, the time section is today's. A pack with no time estimate has no time
  // section to leave out: no warning and no marker (fix round 1, M3).
  const hasTime = renderedEstimates(roi.estimates).some((e) => e.section === "time");
  const readiness = hasTime && draft.audit && audit?.id === draft.audit.id ? (audit.readiness ?? null) : null;
  if (readiness) warnings.push(readiness.shown ? TIME_WITH_ROLE_PRICES : TIME_HOURS_HIDDEN);
  const { inputs, errors } = resolveInputs(roi, draft.figures, cite);
  Object.assign(figureErrors, errors);
  const typed = (key: "staff_hours" | "gross_margin", unit: "hours" | "share"): number | null => {
    const r = parseFigure(unit, draft[key]);
    if (r.ok) return r.value;
    figureErrors[key] = r.error;
    return null;
  };
  const staffHours = typed("staff_hours", "hours");
  const margin = typed("gross_margin", "share");

  // 1. Every estimate's need, in pack order. PG5a and PG16: only V evidence is cited, and only V evidence or the prospect's own figure
  // (FC22: read as "Your figure", never cited) gives the need its why text; the figure exists only once the prospect gave every input.
  const needs = roi.estimates.map((est) => {
    const source = whySource(est, cite);
    const business = est.why_basis === "business" && computeEstimate(est, roi, inputs).ok;
    const row = { key: est.key, need: est.need, module: modules[est.module].name, status: moduleStatusText(modules[est.module]), why: source === null && !business ? null : est.why, source };
    return business ? { ...row, why_business: true as const } : row;
  });

  // 2 and 4. A failed estimate is a warning. PG5b: one on an assumption appears only when switched on, and then reads "Assumption".
  // An estimate on a planned module is shown under PLANNED_HEADING and counted nowhere.
  const counted: Estimate[] = [];
  const planned: Estimate[] = [];
  const oneTime: Estimate[] = [];
  let time: ProposalContent["time"] = null;
  let wageMissing = false;
  for (const est of renderedEstimates(roi.estimates)) {
    if (readiness && est.section === "time") continue;
    const r = computeEstimate(est, roi, inputs);
    if (!r.ok) {
      warnings.push(r.why);
      continue;
    }
    const e = r.estimate;
    if (!estimateShown(e, draft.show_estimates)) continue;
    const live = isLive(modules, [est.module]);
    const mark = (l: Labelled) => assumed(l, e.assumption);
    if (est.section === "money") {
      const shown: Estimate = { ...e, ...mapRange(e, mark), units: e.units && { ...e.units, ...mapRange(e.units, mark) } };
      (!live ? planned : est.period === "one_time" ? oneTime : counted).push(shown);
      continue;
    }
    // A formula that is one input name is labelled by that input (Your figure or Assumption), so an uncapped figure never reads
    // "Computed"; anything else stays computed, so a constant cannot borrow a label it does not have.
    const first = e.factors[0];
    const factor = first !== undefined && e.expression.trim() === first.key ? first : null;
    const estimate = factor ? mapRange(e, (l, c) => ({ ...factor[c], value: l.value })) : mapRange(e, mark);
    const wage = inputs.get("cost_per_hour")!;
    // PG3: no dollars unless the wage is shown. PG5b: dollars on an assumed wage need this estimate's switch.
    const t = timeGivenBack({ ...e, ...estimate }, wage, staffHours, draft.show_wage, draft.show_estimates[est.key] === true);
    wageMissing = draft.show_wage && (wage.conservative === null || wage.base === null);
    time = {
      key: factor?.key ?? e.key,
      label: factor?.label ?? e.need,
      estimate,
      cap: staffHours === null ? null : { value: staffHours, unit: "hours", kind: "business" },
      hours: mapRange(t.hours, mark),
      cost: t.cost && mapRange(t.cost, (l) => assumed(l, t.assumption)),
      wage: t.wage,
      capped: t.capped,
      planned: !live,
    };
  }
  const timeCounted = time !== null && !time.planned;

  const totalKind: Kind = counted.some((e) => e.base.kind === "assumption") ? "assumption" : "computed";
  const total: Range | null =
    counted.length === 0 ? null : mapRange(counted[0]!, (_, c) => computed(counted.reduce((sum, e) => sum + e[c].value, 0), "money", counted.map((e) => usd(e[c].value)).join(" + "), totalKind));
  // F1: whole dollars once per case.
  const gross_profit = total && margin !== null ? mapRange(total, (l) => computed(dollarsToCents((l.value / 100) * margin), "money", `${usd(l.value)} × ${pct(margin)}`, l.kind)) : null;

  // Options (PG1), proposal mode only. Option A is the draft's plan and Option B is Starter.
  const optionOf = (key: PlanKey, label: PlanOption["label"]): { option: PlanOption; fee: number | null } => {
    const plan = plans[key];
    const g = planGroups(plan, modules);
    for (const h of g.hidden) warnings.push(`${label} line "${h.title}" is hidden until ${modules[h.module].name} is live.`);
    // The shown lines must add up to the fee, which a priced line on a module that is not live breaks.
    if (plan.monthly_cents !== null && g.shown_cents !== plan.monthly_cents) {
      blockers.push(`${label}: the lines shown add up to ${usd(g.shown_cents)}, not the ${usd(plan.monthly_cents)} monthly fee. Fix the line prices on Plans and prices.`);
    }
    return {
      fee: plan.monthly_cents,
      option: planOption(plan, key, label, { locations: draft.locations, discountBp: annual_discount_bp, onboardingDays: terms.onboarding_days, today }, modules),
    };
  };
  const a = proposal ? optionOf(draft.option_a, "Option A") : null;
  const recommended = PLAN_KEYS.find((key) => plans[key].recommended);
  const b = proposal ? optionOf("starter", "Option B") : null;

  // 3. Software.
  const sw = softwareSection(draft.tools, catalog, modules, cite);
  const software: ProposalContent["software"] =
    sw.rows.length === 0
      ? null
      : { rows: sw.rows, today: sw.today, stop: sw.stop, stays: sw.stays, after: a && b ? [a, b].map(({ option }) => afterTrifecta(sw.stays, option.prices.monthly_all, option.label, sw.today.value)) : [] };

  // Break-even, proposal mode only: on the business's figure or a sourced benchmark, never on our assumption (PG5) or a blank (F12).
  let break_even: ProposalContent["money"]["break_even"] = null;
  if (b && b.fee !== null) {
    const unit = inputs.get(roi.unit.input)!;
    const per = unit.base;
    if (per === null || per.value <= 0 || unit.basis === "assumption") warnings.push(`Break-even needs ${unit.label}.`);
    else {
      const fee = b.option.prices.monthly_all;
      // PG9: a coverage claim must always hold, so the count rounds up to the next tenth, and is never below 0.1. In whole cents, so an
      // exact multiple gains no tenth.
      const jobs = Math.max(1, Math.ceil((fee * 10) / per.value)) / 10;
      const one = jobs === 1;
      const noun = roi.unit.label;
      break_even = {
        text: `At ${unit.basis === "business" ? "your" : "the benchmark"} ${usd(per.value)} per ${noun}, ${showValue({ value: jobs, unit: "count" })} ${noun}${one ? "" : "s"} a month ${one ? "covers" : "cover"} Option B (${usd(fee)} a month).`,
        jobs: { ...computed(jobs, "count", `${usd(fee)} ÷ ${usd(per.value)}, rounded up to the next tenth`), ...(per.source === undefined ? {} : { source: per.source }) },
      };
    }
  }
  if (wageMissing && time?.cost === null) warnings.push('"Time given back" shows hours only: enter Hourly wage.');
  if (catalogStale(today)) warnings.push(`Catalog prices were checked on ${CATALOG_CHECKED}, more than 90 days ago. Re-check the vendor pages before sending.`);

  // Proof (PG2b): the offer's demo link and the deal's missed-call test (draftSchema holds all three or none). A test dated after
  // today is refused.
  const mct = draft.missed_call_test;
  let proofTest: NonNullable<ProposalContent["proof"]>["test"] = null;
  if (mct.date !== "" && mct.placed !== "" && mct.answered !== "") {
    const [placed, answered] = [Number(mct.placed), Number(mct.answered)];
    if (mct.date > today) figureErrors["missed_call_test.date"] = "The test date cannot be after today.";
    else if (Number.isInteger(placed) && Number.isInteger(answered) && placed >= 1 && answered >= 0 && answered <= placed) {
      const recording_url = mct.recording_url || null;
      const source = cite({ name: "Our missed-call test", url: recording_url, date: mct.date, kind: TEST_KIND });
      proofTest = {
        date: mct.date,
        placed: { value: placed, unit: "count", kind: "sourced", source },
        answered: { value: answered, unit: "count", kind: "sourced", source },
        unanswered: computed((placed - answered) / placed, "share", `(${placed} − ${answered}) ÷ ${placed}`),
        recording_url,
      };
    }
  }
  const demo_url = terms.demo_url || null;

  // One Sources list in reading order, one entry per link (per name when there is none). What we observed is one entry per name, link and
  // day, so an item seen on a later day never reads the first day (re-review R-1, EN407).
  const sources: SourceRef[] = [];
  const at = (n: number): number => {
    const ref = refs[n - 1]!;
    const i = sources.findIndex((s) =>
      ref.kind === OBSERVED_KIND ? s.kind === OBSERVED_KIND && s.name === ref.name && s.url === ref.url && s.date === ref.date
      : ref.url === null ? s.url === null && s.name === ref.name : s.url === ref.url);
    if (i >= 0) return i + 1;
    sources.push(ref);
    return sources.length;
  };
  const lead = found ? 1 : 0; // What we found is section 1 when present, so the sections the headline names move down one
  const shown = renumber(
    {
      ...(found && { found }),
      headline: {
        money: total && mapRange(total, (l) => computed(floorTo100(l.value), "money", `Section ${2 + lead} monthly total, rounded down to $100`, l.kind)),
        hours: time && timeCounted ? mapRange(time.hours, (l) => computed(Math.floor(l.value), "hours", `Section ${4 + lead}, rounded down to whole hours`, l.kind === "assumption" ? "assumption" : "computed")) : null,
        software: software && software.stop.value > 0 ? software.stop : null,
      },
      needs,
      // Reading order: the counted rows and their sums, then the planned rows under PLANNED_HEADING.
      money: { counted, one_time: oneTime, total, gross_profit, break_even, planned },
      software,
      time,
      proof: demo_url === null && proofTest === null ? null : { demo_url, test: proofTest },
    },
    at,
  );

  const inboxLive = isLive(modules, ["inbox"]);
  const metrics = [
    ...(isLive(modules, ["ai_agents"]) ? [`At least ${promise.answer_rate_pct}% of calls that reach our line are answered, by the AI or by a person it transfers to.`] : []),
    ...(inboxLive ? [`At least ${promise.text_share_pct}% of web-form text replies go out within ${promise.text_seconds} seconds.`] : []),
  ];
  const content: ProposalContent = {
    v: 1,
    number,
    mode,
    prepared_for: { person: draft.prepared_for.person.trim(), business: draft.prepared_for.business.trim() },
    prepared_by: agencyName,
    date: today,
    locations: draft.locations,
    pack: { key: pack.key, name: pack.name, version: pack.version },
    catalog_checked: CATALOG_CHECKED,
    // Frozen at send: the statuses this proposal was built on.
    modules: MODULE_KEYS.map((key) => {
      const { name, status, delivered_on, roadmap } = modules[key];
      return { key, name, status, delivered_on, roadmap };
    }),
    ...shown,
    ...(readiness && { time_left_out: true as const }),
    options: a && b ? { a: a.option, b: b.option, annual_discount_bp, ...(recommended && { recommended }) } : null,
    guarantee: proposal
      ? {
          metrics,
          refund: metrics.length === 0 ? null : `If we miss ${metrics.length === 1 ? "it" : "either"} in a calendar month, measured from the system's own call and message logs, which you can see, that month's fee is refunded in full.`,
          not_promised: found ? NOT_PROMISED_AFTER_FOUND : NOT_PROMISED,
        }
      : null,
    next_steps: {
      text: [`Onboarding: live within ${terms.onboarding_days} days of the kickoff call.${inboxLive ? ` ${TEXTING_WAIT}` : ""}`, `Pilot: ${terms.pilot_days} days, then you decide whether to continue.`],
      actions: proposal
        ? [
            ...(payUrl ? [{ kind: "pay" as const, label: "Pay the setup fee", url: payUrl, ...(payLinkId && { link_id: payLinkId }) }] : []),
            { kind: "book_call", label: "Book a call", url: terms.booking_url },
            { kind: "reply", label: "Reply to accept", mailto: `mailto:${terms.reply_email}?subject=${encodeURIComponent(`Proposal P-${number}: I'd like to go ahead`)}` },
          ]
        : [{ kind: "book_call", label: "Book a call to go through your options", url: terms.booking_url }],
    },
    note: draft.note.trim() || null,
    sources,
    what_if_keys: roi.inputs.filter((i) => i.what_if).map((i) => i.key),
    proposal_targets: {
      money: counted.map((e) => ({ key: e.key, need: e.need, base_cents: e.base.value })),
      money_total_base_cents: total?.base.value ?? null,
      hours_base: time && timeCounted ? time.hours.base.value : null,
    },
  };

  if (Object.keys(figureErrors).length > 0) blockers.push("Fix the highlighted figures.");
  blockers.push(...sw.errors);
  // F18: one catch-all over every text leaf of the content, the note included, each tested on its own.
  if (!TEXT_BACK_CLEARED && [...leaves(content)].some((s) => TEXT_BACK.test(s))) blockers.push(TEXT_BACK_MESSAGE);
  return { content, warnings, blockers, figureErrors };
}

const KINDS: ReadonlySet<unknown> = new Set<Kind>(["business", "sourced", "assumption", "computed"]);
const UNITS: ReadonlySet<unknown> = new Set(ROI_UNITS);
const LABEL_KEYS = new Set(["value", "unit", "kind", "source", "formula"]);
const CITABLE_KINDS: ReadonlySet<unknown> = new Set([null, TEST_KIND, OBSERVED_KIND, BASIS_WORDS.V, BASIS_WORDS.D]);

// The send's last check (spec §5): every number in the sections the prospect reads carries a label. `options` (the agency's own
// prices, F22a), `proposal_targets` and `what_if_keys` are not walked.
export function factsCheck(content: ProposalContent): string[] {
  const problems: string[] = [];
  const listed = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= content.sources.length;
  const walk = (node: unknown, path: string): void => {
    if (typeof node === "number") {
      problems.push(`${path}: a number has no label`);
      return;
    }
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((x, i) => walk(x, `${path}.${i}`));
      return;
    }
    const o = node as Record<string, unknown>;
    if ("kind" in o) {
      if (typeof o.value !== "number" || !Number.isFinite(o.value) || !UNITS.has(o.unit) || !KINDS.has(o.kind)) {
        problems.push(`${path}: unknown label kind`);
        return;
      }
      if (o.kind === "sourced" && o.source == null) problems.push(`${path}: a sourced number has no source`);
      if (o.source != null && !listed(o.source)) problems.push(`${path}: Source ${String(o.source)} is not in the Sources list`);
      if (o.formula !== undefined && typeof o.formula !== "string") problems.push(`${path}: a formula is not text`);
      else if (o.kind === "computed" && !o.formula) problems.push(`${path}: a computed number has no formula`);
      for (const [k, v] of Object.entries(o)) if (!LABEL_KEYS.has(k)) walk(v, `${path}.${k}`);
      return;
    }
    const estimate = "need" in o && "period" in o;
    if (estimate && (o.conservative == null || o.base == null)) problems.push(`${path}: an estimate needs a conservative and a base value`);
    for (const [k, v] of Object.entries(o)) {
      // A need row's citation is the only bare number besides a Labelled's own.
      if (k === "source" && "need" in o && !estimate) {
        if (v !== null && !listed(v)) problems.push(`${path}.source: Source ${String(v)} is not in the Sources list`);
        continue;
      }
      walk(v, `${path}.${k}`);
    }
  };
  for (const key of ["headline", "needs", "money", "software", "time", "proof"] as const) walk(content[key], key);
  // Audit Task 14: every gap in What we found cites a listed source of what we observed
  content.found?.items.forEach((item, i) => {
    if (!listed(item.source)) problems.push(`found.items.${i}: a finding has no source`);
    else if (content.sources[item.source - 1]!.kind !== OBSERVED_KIND) problems.push(`found.items.${i}: a finding cites a source that is not what we observed`);
  });
  // PG5a: a pack source (no kind), our own test, what a reviewed audit observed, or a catalog price read on the vendor's page (V) or
  // derived from such figures (D).
  content.sources.forEach((s, i) => {
    if (!CITABLE_KINDS.has(s.kind)) problems.push(`sources.${i}: Source ${i + 1} is "${String(s.kind)}", which a proposal may not cite`);
  });
  return problems;
}

// What `proposal_view` returns, checked before the page renders it.
export function readProposalView(data: unknown): { content: ProposalContent; valid_until: string } | null {
  if (data === null || typeof data !== "object") return null;
  const { content, valid_until } = data as { content?: unknown; valid_until?: unknown };
  if (content === null || typeof content !== "object" || (content as { v?: unknown }).v !== 1) return null;
  if (typeof valid_until !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valid_until)) return null;
  return { content: content as ProposalContent, valid_until };
}

