// The funding-readiness checklist (Funding Task 15, spec §8; research BC §8.2): pure, client-safe. The result is counts and words, "N of M
// ready" per lane with the blockers, the inputs that cannot be judged yet and the ones that need a refresh. There is no weighted formula
// and no score, because no source gives weights (BC §8.2); each rule uses a sourced threshold, and an input with no sourced cutoff is
// shown without a pass or fail.
import { dayWords, formatMoney, plural } from "@/lib/format";
import { daysBetween } from "@/lib/time";
import type { ReadinessInputs } from "./readiness-schema";
import { READINESS_MAX_UTILIZATION, READINESS_REFRESH_DAYS, TIER2_MIN_VERIFIED } from "./thresholds";

// Word for word from spec §8 (BC §8.2), wherever the checklist appears.
export const READINESS_LABEL =
  "Trifecta readiness checklist. An internal Trifecta convention. It is not a credit score, not a lender or issuer score, and not a prediction or promise of approval.";

// The pipelines whose deals show the checklist (packs/overlays/funding.json and credit-repair.json), and the lanes each shows: a business
// funding deal is judged on the business (Task 36, FR58); the others show both.
export type ReadinessLane = "personal" | "business";
// in the order shown: the lane that fits the product first (F2-J, ruling EN941, 7)
const READINESS_LANES: Record<string, readonly ReadinessLane[]> = {
  personal_funding: ["personal", "business"],
  business_credit: ["business", "personal"],
  credit_repair: ["personal", "business"],
  business_funding: ["business"],
};
export const readinessLanes = (pipelineKey: string): readonly ReadinessLane[] | null =>
  Object.hasOwn(READINESS_LANES, pipelineKey) ? READINESS_LANES[pipelineKey]! : null;
// F2-J (ruling EN941, 7): the contact page shows both lanes, the one that fits the contact's newest funding deal first (`pipelineKeys`: the
// contact's deals' pipelines, oldest first); personal first when none is a funding deal
export const contactLanes = (pipelineKeys: readonly (string | null | undefined)[]): readonly ReadinessLane[] => {
  const newest = pipelineKeys.findLast((key) => readinessLanes(key ?? "") !== null);
  return [...new Set<ReadinessLane>([...(newest ? readinessLanes(newest)! : []), "personal", "business"])];
};
// The funding pack's business bureau score fields on a business credit deal (PAYDEX, Intelliscore Plus, Equifax; BC §2.2).
export const BUREAU_SCORE_FIELDS = ["paydex", "intelliscore", "equifax_business_score"] as const;

// The card's own words (the claims test reads every entry).
export const READINESS_WORDS = {
  title: "Readiness checklist",
  blockers: "Blockers",
  notYet: "Not judged yet",
  stale: "Needs refresh",
  shown: "Shown without pass or fail",
  update: "Update the checklist inputs",
  updateShort: "Update the inputs",
  howToFix: "How to fix:",
  updateHint: "Fill in only what you checked. Blank fields keep their saved value. Each value you enter is dated with the date below; a report review is dated by its own date.",
  clear: "Clear the saved value",
  asOf: "As of",
  save: "Save inputs",
  saved: "Saved the readiness inputs.",
  nothing: "Enter at least one input to save.",
  future: "Use today or an earlier date",
};

export type Dated<T> = { value: T; as_of: string };

// The inputs' schema (readinessInputsSchema) lives in readiness-schema.ts, so the browser's card does not bundle zod; only the type is here.
export type { ReadinessInputs };

export type ReadinessFacts = {
  verifiedTradelines: number;
  bureauScorePresent: boolean;
  softPullAuthorized: boolean;
  documentsReady: boolean | null;
  missingDocuments?: string[]; // the chosen lender's document classes with no stored file on the deal, by label (Task 24)
  lender: { name: string; max_dti_bp: number | null; min_annual_income_cents: number | null } | null;
  annualIncomeCents: number | null;
  monthlyDebtCents: number | null;
};

// `blockedBy` and `notYetBy`: the checklist item of each blocker and of each item not judged yet, in the same order (Task 98-3e and its
// review m1: the card offers where to fix each one).
export type Lane = {
  ready: number;
  total: number;
  blockers: string[];
  blockedBy: string[];
  notYet: string[];
  notYetBy: string[];
  shown: { label: string; value: string }[];
  stale: string[];
};

// The items the checklist's own inputs decide (the card's "Update the checklist inputs" form); the others read the file's facts.
export const INPUT_ITEMS: readonly string[] = [
  "Total utilization", "Highest card utilization", "Open late or collection items", "Report reviewed and errors disputed", "Business entity, EIN and bank account",
  "Address and phone consistent", "D-U-N-S number", "Payments past terms",
];

// Where to go for an item the inputs do not hold, when the page showing the card has no link for it (Task 98-3 review m1: never a dead end).
export const HOW_TO_FIX: Record<string, string> = {
  "Documents for the lender": "Choose a lender on the client's funding deal, then ask for its documents with Request documents.",
  "Soft-pull authorization": "Ask the client for it with Request documents on their funding deal.",
  "Debt-to-income": "Choose a lender on the client's funding deal; the stated income and monthly debts are fields of that deal.",
  "Minimum income": "Choose a lender on the client's funding deal; the stated income is a field of that deal.",
  "Verified tradelines": "Add tradelines and the bureau reports that show them on the client's business credit deal.",
  "Business bureau score": "Enter a PAYDEX, Intelliscore Plus or Equifax business score on the client's business credit deal.",
};

// "Personal: 3 of 8 ready"
export const laneText = (name: string, lane: Lane) => `${name}: ${lane.ready} of ${lane.total} ready`;

// 0.31 → "31%"; 3600 basis points → "36%"
const pct = (share: number) => `${Math.round(share * 1000) / 10}%`;

type Verdict = { kind: "ready" } | { kind: "blockers" | "notYet"; text: string };
const READY: Verdict = { kind: "ready" };
const blocker = (text: string): Verdict => ({ kind: "blockers", text });
const notYet = (text: string): Verdict => ({ kind: "notYet", text });

// `pipelineKey`: the deal's pipeline when the card is on a deal page; the contact page passes none.
export function readiness(
  inputs: ReadinessInputs,
  facts: ReadinessFacts,
  today: string,
  settings: { minVerified: number; refreshDays: number } = { minVerified: TIER2_MIN_VERIFIED, refreshDays: READINESS_REFRESH_DAYS },
  pipelineKey: string | null = null,
): { label: string; personal: Lane; business: Lane } {
  const isStale = (input: Dated<unknown>) => daysBetween(input.as_of, today) > settings.refreshDays;
  const lane = (): Lane => ({ ready: 0, total: 0, blockers: [], blockedBy: [], notYet: [], notYetBy: [], shown: [], stale: [] });

  // One checklist item. Its dated inputs come first: one not entered yet is not judged, and one older than the refresh age needs a
  // refresh; neither counts as ready. Only then does the rule decide (it reads the inputs it named).
  function item(into: Lane, name: string, dated: (Dated<unknown> | null | undefined)[], rule: () => Verdict) {
    into.total += 1;
    if (dated.some((input) => input == null)) {
      into.notYet.push(`${name}: not entered yet`);
      into.notYetBy.push(name);
    }
    else if (dated.some((input) => input && isStale(input))) into.stale.push(`${name}: needs refresh`);
    else {
      const verdict = rule();
      if (verdict.kind === "ready") into.ready += 1;
      else into[verdict.kind].push(verdict.text);
      if (verdict.kind === "blockers") into.blockedBy.push(name);
      if (verdict.kind === "notYet") into.notYetBy.push(name);
    }
  }
  // An input with no sourced cutoff: its value and date, never a pass or fail.
  function show<T>(into: Lane, name: string, input: Dated<T> | null | undefined, text: (value: T) => string) {
    if (!input) return;
    into.shown.push({ label: name, value: `${text(input.value)} (as of ${dayWords(input.as_of)})` });
    if (isStale(input)) into.stale.push(`${name}: needs refresh`);
  }
  const atMost = (name: string, share: number) =>
    share <= READINESS_MAX_UTILIZATION ? READY : blocker(`${name} is ${pct(share)}, above ${pct(READINESS_MAX_UTILIZATION)}`);
  const none = (n: number, text: string) => (n === 0 ? READY : blocker(text));
  const done = (value: boolean, text: string) => (value ? READY : blocker(text));

  const p = inputs.personal ?? {};
  const personal = lane();
  item(personal, "Total utilization", [p.total_utilization], () => atMost("Total utilization", p.total_utilization!.value));
  item(personal, "Highest card utilization", [p.max_card_utilization], () => atMost("Highest card utilization", p.max_card_utilization!.value));
  item(personal, "Open late or collection items", [p.open_negative_items], () => {
    const n = p.open_negative_items!.value;
    return none(n, plural(n, "open late or collection item", "open late or collection items"));
  });
  // the review is judged by its own date, not by when it was entered
  const review = p.report_reviewed_on && { value: p.report_reviewed_on.value, as_of: p.report_reviewed_on.value };
  item(personal, "Report reviewed and errors disputed", [review, p.open_errors], () => {
    const n = p.open_errors!.value;
    return none(n, `${plural(n, "report error", "report errors")} still open`);
  });

  // From the facts, so never stale. Debt-to-income and minimum income compare only with the chosen lender's stored rule (BC §8.2).
  const { lender, annualIncomeCents: income, monthlyDebtCents: debt } = facts;
  item(personal, "Documents for the lender", [], () =>
    facts.documentsReady === null
      ? notYet(lender ? `Documents for the lender: needs ${lender.name}'s document list` : "Documents for the lender: needs a chosen lender")
      : facts.documentsReady
        ? READY
        : blocker(`Documents for ${lender?.name ?? "the lender"} are not all on file${facts.missingDocuments?.length ? `: ${facts.missingDocuments.join(", ")}` : ""}`),
  );
  item(personal, "Soft-pull authorization", [], () => (facts.softPullAuthorized ? READY : blocker("No soft-pull authorization on file")));
  item(personal, "Debt-to-income", [], () => {
    if (!lender) return notYet("Debt-to-income: needs a chosen lender");
    if (lender.max_dti_bp === null) return notYet(`Debt-to-income: ${lender.name} states no maximum`);
    if (income === null || debt === null || income <= 0) return notYet("Debt-to-income: needs the client's stated income and monthly debts");
    // monthly debt ÷ monthly income, compared in whole numbers so 36% is exactly 36%
    return debt * 12 * 10_000 <= lender.max_dti_bp * income
      ? READY
      : blocker(`Debt-to-income is ${pct((debt * 12) / income)}, above ${lender.name}'s stated maximum of ${pct(lender.max_dti_bp / 10_000)}`);
  });
  item(personal, "Minimum income", [], () => {
    if (!lender) return notYet("Minimum income: needs a chosen lender");
    if (lender.min_annual_income_cents === null) return notYet(`Minimum income: ${lender.name} states no minimum`);
    if (income === null) return notYet("Minimum income: needs the client's stated income");
    return income >= lender.min_annual_income_cents
      ? READY
      : blocker(`Stated annual income of ${formatMoney(income)} is below ${lender.name}'s stated minimum of ${formatMoney(lender.min_annual_income_cents)}`);
  });
  show(personal, "Hard inquiries in the last 12 months", p.hard_inquiries_12m, String);
  show(personal, "Accounts opened recently", p.recent_accounts, String);
  show(personal, "Score on file", p.score, (s) => `${s.score}, ${s.bureau}, ${s.model}`);

  const b = inputs.business ?? {};
  const business = lane();
  // one item, as the sources list it (BC §8.2, spec §8): ready when all three are done; the blocker names what is missing
  item(business, "Business entity, EIN and bank account", [b.entity, b.ein, b.bank_account], () => {
    const parts: [boolean, string][] = [
      [b.entity!.value, "business entity"],
      [b.ein!.value, "EIN"],
      [b.bank_account!.value, "business bank account"],
    ];
    const missing = parts.flatMap(([ok, part]) => (ok ? [] : [part]));
    return missing.length === 0 ? READY : blocker(`No ${missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} or ${missing.at(-1)}`} yet`);
  });
  item(business, "Address and phone consistent", [b.address_phone_consistent], () =>
    done(b.address_phone_consistent!.value, "Address and phone are not consistent everywhere yet"),
  );
  // Ruling EN951 (C584): these are business credit steps (BC §2, §8.2). No source gives a business funding lender's cutoff for them, so a
  // business funding deal shows them without a pass or fail; lender fit stays in the lender match.
  if (pipelineKey === "business_funding") {
    show(business, "D-U-N-S number", b.duns_issued, (issued) => (issued ? "issued" : "not issued"));
    business.shown.push(
      { label: "Verified tradelines", value: String(facts.verifiedTradelines) },
      { label: "Business bureau score", value: facts.bureauScorePresent ? "on file" : "none on file" },
    );
  } else {
    item(business, "D-U-N-S number", [b.duns_issued], () => done(b.duns_issued!.value, "No D-U-N-S number issued yet"));
    item(business, "Verified tradelines", [], () =>
      facts.verifiedTradelines >= settings.minVerified
        ? READY
        : blocker(`${plural(facts.verifiedTradelines, "verified tradeline", "verified tradelines")}, ${settings.minVerified} needed`),
    );
    item(business, "Business bureau score", [], () => (facts.bureauScorePresent ? READY : blocker("No business bureau score on file yet")));
  }
  item(business, "Payments past terms", [b.payments_past_terms], () => {
    const n = b.payments_past_terms!.value;
    return none(n, plural(n, "payment past terms", "payments past terms"));
  });
  show(business, "Years in business", b.years_in_business, String);

  return { label: READINESS_LABEL, personal, business };
}
