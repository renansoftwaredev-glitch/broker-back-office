// The one-page report (Audit Task 12; spec §3, §6, §8; plan refresh §T12). Pure: the review action builds it on the server from the stored
// findings and freezes it once; the report page renders it, and the live Google part is added at render (spec §7), never stored here.
//  * What you lack: the open gaps, highest severity first, then check order; up to 6, the rest counted.
//  * What you need: the industry's need over the finding's default; one line per need with every gap number it answers.
//  * What you could save: each tool seen and priced in the catalog, at its lowest listed price. Counted only when that lowest row is a
//    proposal source (isProposalSource) and every module it needs is live (spec §3 rule 2); otherwise one reason. "If you pay for it".
//  * What you could gain: the industry's estimates for the gaps shown, on the pack's benchmarks (no business figures), never summed;
//    one resting on an assumption stays hidden unless the reviewer shows it, and then reads "Assumption" (PG5b).
//  * Sources: one numbered list in reading order, one entry per name and address. An outside source whose name or address names AI, a tool
//    or a vendor is dropped and its fact reads as an assumption (Rulings EN374, EN405); the business's own pages and the catalog prices of
//    its own tools are never checked for those words (review I-2; EN405's exemption).
// auditFactsCheck refuses a report with an unlabelled number, a sourced number without its source, a gap without a source, a sentence the
// claims check refuses, a gain without both ends, a headline gain that is not one shown, or a rate made from test calls.
//  * Your time-back plan (Task AR-4a, ai-readiness-spec.md revision 2.1 §10.1): page 2, `readiness`, built by AR-3b's buildReadiness from a
//    finished owner interview only (a draft is a review warning, never a blocker, §5 item 3), its hours and money only when the reviewer
//    switched them on (PG5b, off by default). auditFactsCheck walks it too (readinessProblems below).
import { dayIn, dayWords } from "@/lib/format";
import { claimProblems, outsideSourceNamesTool } from "@/lib/funding/claims";
import { BASIS_WORDS, type CatalogRow, isProposalSource, priceLabel } from "@/lib/proposals/catalog";
import type { RoiPack } from "@/lib/proposals/draft";
import { type Cite, computeEstimate, estimateShown, type Labelled, type Range, resolveInputs, type SourceRef } from "@/lib/proposals/figures";
import { isLive, type ModuleRegistry } from "@/lib/proposals/modules";
import { localDate } from "@/lib/time";
import { CHECK_KEYS, CHECK_LABELS, FINDINGS, isFindingKey } from "./checks";
import type { AuditBlock } from "./industries";
import type { SavedInterview } from "./interview";
import type { AuditDetail, AuditEvidence, AuditFinding } from "./load";
import { buildReadiness, type ReadinessPart } from "./readiness";
import { PACK_BUSINESS_TYPES, readinessWordProblems } from "./readiness-registry";

export const REPORT_CAPS = { lacks: 6, needs: 6, save: 4, gain: 3, nearby: 3, sources: 10 } as const;

export type AuditReport = {
  v: 1;
  business: string;
  url: string;
  city: string | null;
  checked_on: string;
  prepared_by: string;
  glance: { gaps: number; save: Labelled | null; largest_gain: Range | null };
  lacks: { n: number; key: string; sentence: string; source: number }[];
  needs: { lacks: number[]; sentence: string }[];
  // `unit` and `per_user` are the lowest row's: a price per seat or user, or one price for the plan (fix round 1, I2)
  save: { tool: string; seen_on: string; price: Labelled | null; unit: string; per_user: boolean; price_label: string; counted: boolean; reason: string | null }[];
  // the counted prices added up only when they share a unit (EN396 (7)): flat prices, or one price per seat, user, location or other unit;
  // null when they differ. `save_total_unit` is that one price's unit ("per seat", "per location"), null for flat prices (fix round 2, R-M1).
  save_total: Labelled | null;
  save_total_unit: string | null;
  // `sources`: the Sources numbers of the gain's sourced figures (fix round 1, I3); "Assumption" when a figure is ours or its source was dropped
  gains: { lack: number; key: string; need: string; estimate: Range; formula: string; label: "Estimate" | "Assumption"; sources: number[] }[];
  not_checked: string[];
  more: number;
  sources: SourceRef[];
  method: string;
  // the gaps past the page's 6, on a page of their own after the report (after page 2 when there is one), only when the reviewer ticked "Include the evidence page"
  evidence_page: { sentence: string; source: number }[] | null;
  // page 2, from a finished owner interview (AR-4a); absent from reports frozen before it, which read as before (`v` stays 1)
  readiness?: ReadinessPart | null;
};

export type ReportInput = {
  audit: AuditDetail;
  pack: RoiPack | null;
  audit_block: AuditBlock | null;
  catalog: readonly CatalogRow[];
  modules: ModuleRegistry;
  prepared_by: string;
  show_estimates: Record<string, boolean>;
  today: string;
  include_evidence_page?: boolean;
  zone: string; // the account's time zone: the report's day and its sources' dates are its day (fix round 1, I1)
  interview?: SavedInterview | null; // the audit's owner interview as the review read it (AR-4a)
  show_readiness_figures?: boolean; // the switch Show hours and money back (Assumption); off unless true (PG5b)
};

export const DRAFT_INTERVIEW = "The owner interview is not finished, so the report goes without its second page.";

const OBSERVED = "what we observed";
const SOURCED = "sourced"; // a pack's outside source, the only kind the EN405 check reads
const TEST_KEYS = new Set(["call_not_answered", "no_callback", "after_hours_not_answered", "text_no_reply", "text_slow_reply"]);
// a skipped check's reason, as a prospect may read it (the staff words can name tools or the account's AI limit)
const PROSPECT_REASONS: Record<string, string> = {
  ROBOTS_DISALLOWED: "your site asks automated readers not to read it",
  NO_PLACE: "no Google listing was chosen",
  OPTED_OUT: "you asked us not to read your site",
};
const shortUrl = (url: string) => (URL.canParse(url) ? `${new URL(url).host}${new URL(url).pathname === "/" ? "" : new URL(url).pathname}` : url);

/** A tool's lowest priced catalog row (any plan, any basis), or null when the catalog prices none: the save part and the proposal feed. */
export const lowestRow = (catalog: readonly CatalogRow[], tool: string): CatalogRow | null =>
  catalog.filter((r) => r.tool === tool && r.price_cents !== null).reduce<CatalogRow | null>((low, r) => (low === null || r.price_cents! < low.price_cents! ? r : low), null);

// What a person saw, by the check it belongs to (spec §4.4: the person's log is the source).
const PERSON_SOURCES: Partial<Record<string, string>> = {
  response: "Our test calls and texts", booking: "Our test calls and texts", reviews: "What we saw on your Google listing", ads: "What we saw in the public ad libraries",
  social: "What we saw on your social profiles", profile: "Our search of Google Maps",
};

// A source of what we saw, from a gap's first piece of evidence.
function observed(e: AuditEvidence, check: string, zone: string): SourceRef {
  const date = dayIn(e.capturedAt, zone);
  if (e.kind === "page" || e.kind === "pages_read") return { name: e.kind === "page" ? "A page of your site we read" : "The pages of your site we read", url: e.url, date, kind: OBSERVED };
  if (e.kind === "api") return { name: e.note ?? "A public speed test of your site", url: e.url, date, kind: OBSERVED };
  if (e.kind === "quote") return { name: "The answers to the questions we asked online", url: null, date, kind: OBSERVED };
  if (e.kind === "screenshot") return { name: "Google's mobile speed test of your site", url: e.url, date, kind: OBSERVED };
  return { name: PERSON_SOURCES[check] ?? "What we saw ourselves", url: null, date, kind: OBSERVED };
}

export function buildAuditReport(input: ReportInput): { report: AuditReport | null; warnings: string[]; blockers: string[] } {
  const { audit, pack, audit_block: block, catalog, modules, show_estimates: show } = input;
  const warnings: string[] = [];
  const blockers: string[] = [];
  const sources: SourceRef[] = [];
  // EN374, EN405: an outside source (the pack's) that names AI, a tool or a vendor is never listed; the caller then reads its fact as an
  // assumption. What we observed on the business's own site, and a catalog price of its own tool, are never checked (review I-2).
  const cite = (ref: SourceRef): number | null => {
    if (ref.kind === SOURCED && outsideSourceNamesTool(ref)) return null;
    // one entry per name, address and day: what we saw on two days is two observations, each with its own day (re-review R-1, EN407)
    const at = sources.findIndex((s) => s.name === ref.name && s.url === ref.url && s.date === ref.date);
    if (at >= 0) return at + 1;
    return sources.push(ref);
  };

  const order = (f: AuditFinding) => CHECK_KEYS.indexOf(f.check);
  const open = audit.parts.flatMap((p) => p.findings);
  const allLacks = open.filter((f) => f.kind === "lack").sort((a, b) => b.severity - a.severity || order(a) - order(b) || a.id - b.id);
  for (const f of allLacks) if (f.evidence.length === 0) blockers.push(`A gap has no evidence: ${f.sentence}`);
  const shown = allLacks.slice(0, REPORT_CAPS.lacks);
  const sourceOf = (f: AuditFinding) => (f.evidence[0] ? (cite(observed(f.evidence[0], f.check, input.zone)) ?? 0) : 0);
  const lacks = shown.map((f, i) => ({ n: i + 1, key: f.key, sentence: f.sentence, source: sourceOf(f) }));

  // needs: the industry's own over the finding's default; a pack signal carries its own need
  const needOf = (key: string) => block?.needs?.[key] ?? (isFindingKey(key) ? FINDINGS[key].need : block?.signals.find((s) => s.key === key)?.need ?? null);
  const needs: AuditReport["needs"] = [];
  for (const l of lacks) {
    const sentence = needOf(l.key);
    if (!sentence) continue;
    const same = needs.find((n) => n.sentence === sentence);
    if (same) same.lacks.push(l.n);
    else if (needs.length < REPORT_CAPS.needs) needs.push({ lacks: [l.n], sentence });
  }

  // save: each tool seen, at the lowest price the catalog lists for it
  const save: AuditReport["save"] = [];
  for (const f of open.filter((x) => x.key === "tool_seen" && x.tool)) {
    const t = f.tool!;
    if (save.some((s) => s.tool === t.name)) continue;
    const seenOn = f.evidence[0]?.url ? shortUrl(f.evidence[0].url) : "your site";
    const lowest = t.catalog ? lowestRow(catalog, t.catalog) : null;
    if (!lowest || lowest.basis === "NP") {
      save.push({ tool: t.name, seen_on: seenOn, price: null, unit: "", per_user: false, price_label: "Not in our price list", counted: false, reason: "price not published" });
      continue;
    }
    // only a price read on the vendor's own page is cited to it (fix round 2, R-M3); the rest carry their basis words in the label, no source
    const verified = isProposalSource(lowest);
    const source = verified ? cite({ name: `${lowest.tool} ${lowest.plan}, list price`, url: lowest.url, date: dayWords(lowest.checked), kind: "catalog price" }) : null;
    const price: Labelled = source === null ? { value: lowest.price_cents!, unit: "money", kind: "assumption" } : { value: lowest.price_cents!, unit: "money", kind: "sourced", source };
    // AR-4b fix round 1 (C379): a module still to come is named by no word here; its roadmap words ("the AI receptionist") are the proposal's
    // and fail the report's own word check, which refused the freeze
    const reason = lowest.fit !== "replace" ? "kept: we connect to it"
      : !verified ? "not checked on the vendor's page"
      : source === null ? "price not verified"
      : !isLive(modules, lowest.modules) ? "replaced once ours is ready"
      : null;
    save.push({
      tool: t.name, seen_on: seenOn, price, unit: lowest.unit, per_user: lowest.per_user,
      price_label: `${priceLabel(lowest)}, ${lowest.unit} (${BASIS_WORDS[lowest.basis]}, checked ${dayWords(lowest.checked)})`, counted: reason === null, reason,
    });
  }
  save.sort((a, b) => Number(b.counted) - Number(a.counted));
  const saveShown = save.slice(0, REPORT_CAPS.save);
  const counted = saveShown.filter((s) => s.counted && s.price);
  const save_total: Labelled | null = counted.length === 0 || !sameUnit(counted) ? null
    : { value: counted.reduce((sum, s) => sum + s.price!.value, 0), unit: "money", kind: "computed", formula: counted.map((s) => s.tool).join(" + ") };

  // gains: the pack's estimates for the gaps shown, on its benchmarks only
  const gains: AuditReport["gains"] = [];
  if (pack && block) {
    // the pack's sources are only noted here (a provisional number each); a gain shown cites its own figures' sources below, so Sources holds
    // no source of a figure the page does not use
    const noted: SourceRef[] = [];
    const { inputs } = resolveInputs(pack.roi, {}, ((ref: SourceRef) => noted.push({ ...ref, kind: SOURCED })) as Cite);
    for (const l of lacks) {
      for (const key of block.gains.find((g) => g.finding === l.key)?.estimates ?? []) {
        if (gains.length >= REPORT_CAPS.gain || gains.some((g) => g.key === key)) continue;
        const est = pack.roi.estimates.find((e) => e.key === key);
        if (!est || est.section !== "money") continue;
        const computed = computeEstimate(est, pack.roi, inputs);
        if (!computed.ok) {
          warnings.push(computed.why);
          continue;
        }
        // its sourced figures' sources; one that names AI, a tool or a vendor (EN374, EN405) was never cited by resolveInputs, so its figure
        // is an assumption and the gain rests on it
        const refs = computed.estimate.factors.flatMap((f) => (f.base.kind === "sourced" && f.base.source ? [noted[f.base.source - 1]!] : []));
        const assumption = computed.estimate.assumption;
        if (!estimateShown({ key, assumption }, show)) continue;
        const sources = [...new Set(refs.flatMap((ref) => cite(ref) ?? []))];
        const { conservative, base } = computed.estimate;
        gains.push({ lack: l.n, key, need: est.need, estimate: { conservative, base }, formula: `${conservative.formula} to ${base.formula}`, label: assumption ? "Assumption" : "Estimate", sources });
      }
    }
  }
  const largest = gains.reduce<AuditReport["gains"][number] | null>((max, g) => (max === null || g.estimate.base.value > max.estimate.base.value ? g : max), null);

  const not_checked = audit.checks.flatMap((c) => {
    if (c.status === "person" || c.status === "failed" || c.status === "queued" || c.status === "running") return [`${CHECK_LABELS[c.key]}: not checked`];
    if (c.status !== "skipped") return [];
    const code = c.reasonCode ?? null;
    if (code === "LIVE") return [];
    return [`${CHECK_LABELS[c.key]}: not checked${code && PROSPECT_REASONS[code] ? ` (${PROSPECT_REASONS[code]})` : ""}`];
  });

  const checkedOn = localDate(new Date(audit.startedAt), input.zone);
  const parts = [
    audit.people.pagesRead > 0 ? `we read ${audit.people.pagesRead} public ${audit.people.pagesRead === 1 ? "page" : "pages"} of your site, following its robots.txt` : null,
    audit.checks.some((c) => c.key === "speed" && c.status === "done") ? "ran Google's mobile speed test" : null,
    audit.people.tests.length > 0 ? `a person placed ${audit.people.tests.length === 1 ? "the test call" : "the test calls and texts"} from an ordinary phone` : null,
  ].filter(Boolean);
  const method = parts.length > 0 ? `How we checked: ${parts.join("; ")}.` : "How we checked: what each gap names.";
  if (sources.length > REPORT_CAPS.sources) warnings.push(`The report lists ${sources.length} sources; the page has room for ${REPORT_CAPS.sources}.`);
  if (!pack || !block) warnings.push("No industry is set, so no gains are estimated.");

  // page 2 (AR-4a), after page 1's sources are counted, so its own two never count against page 1's room. The audit's industry sets the
  // business type (as AR-2's save reads it); with none, the interview's answer does. A source naming AI, a tool or a vendor is not cited
  // (cite gives null), and its number 0 is then refused below.
  const interview = input.interview ?? null;
  let readiness: ReadinessPart | null = null;
  if (interview?.status === "done" && interview.finishedAt) {
    readiness = buildReadiness({
      answers: interview.answers,
      business_type: audit.packKey ? (PACK_BUSINESS_TYPES[audit.packKey] ?? null) : interview.businessType,
      told_on: dayIn(interview.finishedAt, input.zone),
      shown: input.show_readiness_figures === true,
      open_gaps: allLacks.map((f) => f.key),
      modules,
      cite: (ref) => cite(ref) ?? 0,
    });
  } else if (interview) warnings.push(DRAFT_INTERVIEW);

  const report: AuditReport = {
    v: 1, business: audit.company || shortUrl(audit.url), url: audit.url, city: audit.city, checked_on: checkedOn, prepared_by: input.prepared_by,
    glance: { gaps: allLacks.length, save: save_total, largest_gain: largest?.estimate ?? null },
    lacks, needs, save: saveShown, save_total, save_total_unit: save_total !== null && perUnit(counted[0]!) ? counted[0]!.unit : null, gains, not_checked, more: Math.max(0, allLacks.length - shown.length), sources, method,
    evidence_page: input.include_evidence_page ? allLacks.slice(REPORT_CAPS.lacks).map((f) => ({ sentence: f.sentence, source: sourceOf(f) })) : null,
    readiness,
  };
  blockers.push(...auditFactsCheck(report));
  return { report: blockers.length > 0 ? null : report, warnings, blockers };
}

const KINDS = new Set(["business", "sourced", "assumption", "computed"]);
// A price per seat, user, location or other unit, by its whole unit and not per_user alone (fix round 2, R-M1): "per location" and
// "per sub-account (location)" rows are per_user false. "Per plan" and "per month" are one price for the plan.
const perUnit = (s: AuditReport["save"][number]): boolean => s.per_user || /\bper (?!plan\b|month\b)/i.test(s.unit);
// Prices that may be added up: flat prices (one for the plan), or a single per-unit price (two per-unit prices of different tools are seats
// or locations of different things).
function sameUnit(rows: AuditReport["save"]): boolean {
  return rows.length === 1 || rows.every((s) => !perUnit(s));
}

/** Every reason the report may not be frozen, in words; [] when it may. */
export function auditFactsCheck(report: AuditReport): string[] {
  const problems: string[] = [];
  const inRange = (n: number | undefined) => n !== undefined && Number.isInteger(n) && n >= 1 && n <= report.sources.length;
  const labelled = (l: Labelled | null, what: string) => {
    if (!l) return;
    if (!KINDS.has(l.kind as string)) problems.push(`${what} has no label.`);
    else if (l.kind === "sourced" && !inRange(l.source)) problems.push(`A sourced ${what.replace(/^An? /, "").toLowerCase()} has no source.`);
    else if (l.kind === "computed" && !l.formula) problems.push(`${what} has no formula.`);
  };
  report.save.forEach((s) => labelled(s.price, "A price"));
  labelled(report.save_total, "The savings total");
  const countedRows = report.save.filter((s) => s.counted && s.price);
  if (report.save_total && !sameUnit(countedRows)) problems.push("The savings total adds prices of different units.");
  else if (report.save_total && report.save_total.value !== countedRows.reduce((sum, s) => sum + s.price!.value, 0)) {
    problems.push("The savings total is not the sum of the counted prices.");
  }
  for (const g of report.gains) {
    if (!g.estimate?.conservative || !g.estimate?.base) problems.push(`The gain for gap ${g.lack} needs both ends of its range.`);
    else {
      labelled(g.estimate.conservative, "A gain");
      labelled(g.estimate.base, "A gain");
    }
    if (g.sources.some((n) => !inRange(n))) problems.push(`The gain for gap ${g.lack} cites a source that is not listed.`);
    else if (g.label === "Estimate" && g.sources.length === 0) problems.push(`The gain for gap ${g.lack} cites no source for its figures.`);
  }
  const head = report.glance.largest_gain;
  if (head && !report.gains.some((g) => g.estimate.conservative.value === head.conservative.value && g.estimate.base.value === head.base.value)) {
    problems.push("The headline gain is not one of the gains shown.");
  }
  for (const l of report.lacks) {
    if (!inRange(l.source)) problems.push(`Gap ${l.n} has no source.`);
    if (TEST_KEYS.has(l.key) && /%|percent|\brate\b/i.test(l.sentence)) problems.push(`Gap ${l.n} makes a rate from test calls.`);
  }
  for (const [i, l] of (report.evidence_page ?? []).entries()) if (!inRange(l.source)) problems.push(`Gap ${REPORT_CAPS.lacks + i + 1} has no source.`);
  // our words; never the business's own address (`seen_on`, review I-2) or a source's, which the outside-source check below reads
  const words = [
    ...report.lacks.map((l) => l.sentence), ...(report.evidence_page ?? []).map((l) => l.sentence), ...report.needs.map((n) => n.sentence), ...report.gains.map((g) => g.need), ...report.not_checked, report.method,
    ...report.save.map((s) => `${s.price_label} ${s.reason ?? ""}`),
  ];
  for (const text of words) for (const p of claimProblems(text)) problems.push(`${p}: ${text}`);
  // EN374, EN405: an outside source names no AI, tool or vendor; what we observed and the catalog prices of the business's own tools are exempt
  for (const s of report.sources) if (s.kind === SOURCED && outsideSourceNamesTool(s)) problems.push(`A source names a tool or a vendor: ${s.name} ${s.url ?? ""}`);
  if (report.readiness) problems.push(...readinessProblems(report.readiness, report.sources, inRange, labelled));
  return problems;
}

// Page 2 is judged by where a value sits, never by its shape or by a key name met anywhere (fix round 1, EN590 M1). A place is the path to
// a value with list positions as "#".
// The plain numbers: the tile's counts, the dated tasks' count, the source numbers, the build weeks (labelled by "Build times are our
// estimates.") and the whole hours printed beside their labelled ends (R1-N6).
// A groundwork line has no hours (§8.2; C376), so its places are not listed.
const PLAIN = new Set(["tile.ready", "tile.after_setup", "tile.groundwork", "dated.count", "sources.#", "hours.whole.#", "windows.#.lines.#.weeks.#",
  "groundwork.lines.#.weeks.#", "windows.#.lines.#.hours.whole.#"]);
// §8.2, §8.4: the hours and money ends, each an assumption that keeps its formula and cites no source (PG5)
const ASSUMED = new Set(["hours.low", "hours.high", "money.low", "money.high", "windows.#.lines.#.hours.low", "windows.#.lines.#.hours.high"]);
// a rate: the owner's wage (business), or a BLS median (sourced, or computed from the yearly one, C364) citing a source page 2 lists
const RATE = "money.rates.#.rate";
// C364: the owner's own figures, at the top level only, kept for the proposal's prefill (AR-5) whether or not the switch was on
const OWN = new Set(["staff_hours_month", "wage_cents"]);
const TOLD = "what you told us";
const isFigure = (v: unknown): boolean => v !== null && typeof v === "object" && "value" in v;
// C376: page 2's one published source is BLS's entry (the medians, §8.4), so a study under any name cannot stand in its place
const isBls = (s: SourceRef): boolean => s.url !== null && URL.canParse(s.url) && new URL(s.url).host === "www.bls.gov";

/**
 * AR-4a (§8.2, §8.4, §10.1, §19 "Unit (AR-4a)"): page 2's own reasons not to freeze.
 *  * With the switch off: no hours, money or formula line anywhere, in any form (C364: the owner's own two figures stay, at the top level).
 *  * Every number is a labelled figure in its place, or one of PLAIN. Shown hours and money carry both labelled ends, each an assumption
 *    with its formula and no source (PG5); a rate is the owner's wage or a published median citing a source page 2 lists; a figure anywhere
 *    else is refused.
 *  * Every sentence and formula passes readinessWordProblems (claimProblems, vendorProblem, the money stems, the owner's choice labels).
 *  * The tile counts the areas' levels.
 *  * The part lists only listed sources, each what you told us or a published one cited by its figures; the outside-source check above also
 *    refuses a published one naming AI, a tool or a vendor (I1), and no study can be cited under any name, since no hours figure may cite.
 * Money is never recomputed from the frozen two-decimal hours: AR-3b's values are the truth (C364).
 */
function readinessProblems(part: ReadinessPart, sources: readonly SourceRef[], inRange: (n: number | undefined) => boolean, labelled: (l: Labelled | null, what: string) => void): string[] {
  const problems: string[] = [];
  const words: string[] = [];
  const cited = new Set<number>();
  const lines = [...part.windows.flatMap((w) => w.lines), ...part.groundwork.lines];
  if (!part.shown && (part.hours != null || part.money != null || part.formula != null || lines.some((l) => l.hours != null))) {
    problems.push("Page 2 shows hours or money, but the switch to show them is off.");
  }
  for (const h of [part.hours, part.money, ...lines.map((l) => l.hours)]) {
    if (h != null && (!isFigure(h.low) || !isFigure(h.high))) problems.push("Page 2 prints hours or money without both labelled ends.");
  }
  // C376 (§8.2): a task after 90 days or behind the groundwork shows its line with no hours
  if ([...part.groundwork.lines, ...part.windows.filter((w) => w.key === "after_90").flatMap((w) => w.lines)].some((l) => l.hours != null)) {
    problems.push("Page 2 prints hours on a line not dated in the first 90 days.");
  }
  const figure = (l: Labelled, at: string, place: string) => {
    labelled(l, "A page 2 figure");
    if (l.formula) words.push(l.formula);
    if (l.source !== undefined) cited.add(l.source);
    // C376: the owner's own figure is theirs, so it cites nothing (a source there would list a study as theirs)
    if (l.kind === "business" && l.source !== undefined) problems.push("The owner's own figures on page 2 cite no source.");
    if (OWN.has(place)) {
      if (l.kind !== "business") problems.push("The owner's own figures on page 2 must be labelled as theirs.");
    } else if (ASSUMED.has(place)) {
      if (l.kind !== "assumption") problems.push("Page 2's hours and money read as an assumption only.");
      else if (!l.formula) problems.push("An assumption on page 2 has no formula.");
      else if (l.source !== undefined) problems.push("An assumption on page 2 cites a source.");
    } else if (place === RATE) {
      if (l.kind !== "business" && l.kind !== "sourced" && l.kind !== "computed") problems.push("A page 2 rate is neither the owner's wage nor a published median.");
      else if (l.kind !== "business" && !part.sources.includes(l.source!)) problems.push("A page 2 figure cites a source page 2 does not list.");
    } else problems.push(`A page 2 figure is where no figure goes (${at}).`);
  };
  const walk = (v: unknown, path: (string | number)[]): void => {
    if (typeof v === "string") words.push(v);
    else if (typeof v === "number") {
      if (!PLAIN.has(path.map((k) => (typeof k === "number" ? "#" : k)).join("."))) problems.push(`A number on page 2 has no label (${path.join(".")}).`);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]));
    else if (v !== null && typeof v === "object") {
      if ("value" in v) figure(v as Labelled, path.join("."), path.map((k) => (typeof k === "number" ? "#" : k)).join("."));
      else for (const [k, x] of Object.entries(v)) walk(x, [...path, k]);
    }
  };
  walk(part, []);
  for (const text of words) for (const p of readinessWordProblems(text)) problems.push(`${p}: ${text}`);
  const count = (level: string) => part.areas.filter((a) => a.level === level).length;
  const { ready, after_setup, groundwork, text: tile } = part.tile;
  if (ready !== count("ready") || after_setup !== count("after_setup") || groundwork !== count("groundwork")
      || tile !== `${ready} ready · ${after_setup} after setup · ${groundwork} groundwork first`) {
    problems.push("Page 2's tile does not count the areas' levels.");
  }
  for (const n of part.sources) {
    if (!inRange(n)) problems.push("Page 2 cites a source that is not listed.");
    else if (sources[n - 1]!.kind !== TOLD && sources[n - 1]!.kind !== SOURCED) problems.push("Page 2 cites a source that is neither what you told us nor a published source.");
    else if (sources[n - 1]!.kind === SOURCED && !cited.has(n)) problems.push("Page 2 lists a published source none of its figures cites.");
    if (inRange(n) && sources[n - 1]!.kind === SOURCED && !isBls(sources[n - 1]!)) problems.push("Page 2's published source is the BLS entry only.");
  }
  return problems;
}
