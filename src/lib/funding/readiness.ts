// The funding-readiness checklist (Funding Task 15, spec §8; research BC §8.2): pure, client-safe. The result is counts and words, "N of M
// ready" per lane with the blockers, the inputs that cannot be judged yet and the ones that need a refresh. There is no weighted formula
// and no score, because no source gives weights (BC §8.2); each rule uses a sourced threshold, and an input with no sourced cutoff is
// shown without a pass or fail.
import { z } from "zod";
import { formatMoney } from "@/lib/format";
import { daysBetween } from "@/lib/time";
import { READINESS_MAX_UTILIZATION, READINESS_REFRESH_DAYS, TIER2_MIN_VERIFIED } from "./thresholds";

// Word for word from spec §8 (BC §8.2), wherever the checklist appears.
export const READINESS_LABEL =
  "Trifecta readiness checklist. An internal Trifecta convention. It is not a credit score, not a lender or issuer score, and not a prediction or promise of approval.";

// The pipelines whose deals show the checklist (packs/overlays/funding.json and credit-repair.json), and the lanes each shows: a business
// funding deal is judged on the business (Task 36, FR58); the others show both.
export type ReadinessLane = "personal" | "business";
const READINESS_LANES: Record<string, readonly ReadinessLane[]> = {
  personal_funding: ["personal", "business"],
  business_credit: ["personal", "business"],
  credit_repair: ["personal", "business"],
  business_funding: ["business"],
};
export const readinessLanes = (pipelineKey: string): readonly ReadinessLane[] | null =>
  Object.hasOwn(READINESS_LANES, pipelineKey) ? READINESS_LANES[pipelineKey]! : null;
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
  updateHint: "Fill in only what you checked. Blank fields keep their saved value. Each value you enter is dated with the date below; a report review is dated by its own date.",
  clear: "Clear the saved value",
  asOf: "As of",
  save: "Save inputs",
  saved: "Saved the readiness inputs.",
  nothing: "Enter at least one input to save.",
  future: "Use today or an earlier date",
};

export type Dated<T> = { value: T; as_of: string };

const day = z.iso.date({ error: "Use a date" });
// null clears a saved input (save_readiness_inputs drops it)
const dated = <T extends z.ZodType>(value: T) => z.strictObject({ value, as_of: day }).nullable().optional();
const count = z.int({ error: "Enter a whole number, 0 or more" }).min(0, "Enter a whole number, 0 or more").max(10_000, "Enter 10,000 or less");
// a share, 0 to 1; staff enter it as a percentage
const share = z.number({ error: "Enter a number from 0 to 100" }).min(0, "Enter a number from 0 to 100").max(1, "Enter a number from 0 to 100");
const yes = z.boolean({ error: "Choose yes or no" });
const label = (what: string) => z.string({ error: `Enter the ${what}` }).trim().min(1, `Enter the ${what}`).max(40, "Use 40 characters or fewer");

export const readinessInputsSchema = z.strictObject({
  personal: z
    .strictObject({
      total_utilization: dated(share),
      max_card_utilization: dated(share),
      open_negative_items: dated(count),
      report_reviewed_on: dated(day),
      open_errors: dated(count),
      hard_inquiries_12m: dated(count),
      recent_accounts: dated(count),
      score: dated(z.strictObject({ score: z.int({ error: "Enter the score as a whole number" }).min(0).max(999, "Enter the score as a whole number"), bureau: label("bureau"), model: label("model") })),
    })
    .optional(),
  business: z
    .strictObject({
      entity: dated(yes),
      ein: dated(yes),
      bank_account: dated(yes),
      address_phone_consistent: dated(yes),
      duns_issued: dated(yes),
      payments_past_terms: dated(count),
      years_in_business: dated(z.number({ error: "Enter a number of years" }).min(0, "Enter a number of years").max(200, "Enter a number of years")),
    })
    .optional(),
});
export type ReadinessInputs = z.infer<typeof readinessInputsSchema>;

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

export type Lane = { ready: number; total: number; blockers: string[]; notYet: string[]; shown: { label: string; value: string }[]; stale: string[] };

// "Personal: 3 of 8 ready"
export const laneText = (name: string, lane: Lane) => `${name}: ${lane.ready} of ${lane.total} ready`;

const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// "2026-10-01" → "Oct 1, 2026"
export const formatDay = (date: string) => dayFormat.format(Date.parse(`${date}T00:00:00Z`));
// 0.31 → "31%"; 3600 basis points → "36%"
const pct = (share: number) => `${Math.round(share * 1000) / 10}%`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Verdict = { kind: "ready" } | { kind: "blockers" | "notYet"; text: string };
const READY: Verdict = { kind: "ready" };
const blocker = (text: string): Verdict => ({ kind: "blockers", text });
const notYet = (text: string): Verdict => ({ kind: "notYet", text });

export function readiness(
  inputs: ReadinessInputs,
  facts: ReadinessFacts,
  today: string,
  settings: { minVerified: number; refreshDays: number } = { minVerified: TIER2_MIN_VERIFIED, refreshDays: READINESS_REFRESH_DAYS },
): { label: string; personal: Lane; business: Lane } {
  const isStale = (input: Dated<unknown>) => daysBetween(input.as_of, today) > settings.refreshDays;
  const lane = (): Lane => ({ ready: 0, total: 0, blockers: [], notYet: [], shown: [], stale: [] });

  // One checklist item. Its dated inputs come first: one not entered yet is not judged, and one older than the refresh age needs a
  // refresh; neither counts as ready. Only then does the rule decide (it reads the inputs it named).
  function item(into: Lane, name: string, dated: (Dated<unknown> | null | undefined)[], rule: () => Verdict) {
    into.total += 1;
    if (dated.some((input) => input == null)) into.notYet.push(`${name}: not entered yet`);
    else if (dated.some((input) => input && isStale(input))) into.stale.push(`${name}: needs refresh`);
    else {
      const verdict = rule();
      if (verdict.kind === "ready") into.ready += 1;
      else into[verdict.kind].push(verdict.text);
    }
  }
  // An input with no sourced cutoff: its value and date, never a pass or fail.
  function show<T>(into: Lane, name: string, input: Dated<T> | null | undefined, text: (value: T) => string) {
    if (!input) return;
    into.shown.push({ label: name, value: `${text(input.value)} (as of ${formatDay(input.as_of)})` });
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
  item(business, "D-U-N-S number", [b.duns_issued], () => done(b.duns_issued!.value, "No D-U-N-S number issued yet"));
  item(business, "Verified tradelines", [], () =>
    facts.verifiedTradelines >= settings.minVerified
      ? READY
      : blocker(`${plural(facts.verifiedTradelines, "verified tradeline", "verified tradelines")}, ${settings.minVerified} needed`),
  );
  item(business, "Business bureau score", [], () => (facts.bureauScorePresent ? READY : blocker("No business bureau score on file yet")));
  item(business, "Payments past terms", [b.payments_past_terms], () => {
    const n = b.payments_past_terms!.value;
    return none(n, plural(n, "payment past terms", "payments past terms"));
  });
  show(business, "Years in business", b.years_in_business, String);

  return { label: READINESS_LABEL, personal, business };
}
