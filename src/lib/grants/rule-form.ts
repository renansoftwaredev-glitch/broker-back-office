// Grant intelligence Task 22 (spec §4.4, §7.1; rulings T19-a, T19-b, T19-c, T19-d, T19-f, T19-g, T22-b): a staff rule's form fields as the
// rows the eligibility engine reads, the words for each kind and rule, and the notes the form gives under codes 25, 22 and 23. Every row
// it makes is checked against the engine's own schema for its kind (RULE_SCHEMAS), so a rule written here is never unreadable in a check.
// Pure and client-safe: the requirement editor shows the words and the save action builds the rows.
import { formatMoney, MAX_VALUE_CENTS, toCents } from "@/lib/money";
import { APPLICANT_CODES } from "./codes";
import { RULE_SCHEMAS } from "./eligibility/comparators";
import type { RequirementKind } from "./eligibility/types";
import { STATES } from "./facts";
import { FLAG_PARTS } from "./wizard";

export const RULE_KINDS = ["applicant_type", "for_profit", "small_business_size", "location", "naics", "max_employees", "min_years", "min_revenue", "max_revenue",
  "certification", "registration", "cost_share", "request_range", "other"] as const satisfies readonly RequirementKind[];

export const KIND_WORDS: Readonly<Record<RequirementKind, string>> = {
  applicant_type: "Who may apply",
  for_profit: "For-profit or not",
  small_business_size: "Small business size standard",
  location: "Location",
  naics: "Industry (NAICS code)",
  max_employees: "Most employees",
  min_years: "Years in business",
  min_revenue: "Least annual revenue",
  max_revenue: "Most annual revenue",
  certification: "Certification",
  registration: "Registration",
  cost_share: "Cost sharing or matching",
  request_range: "Award range",
  other: "Other (judged by staff)",
};

export { COUNT_PERIODS } from "./wizard";

export type RuleRow = { kind: RequirementKind; rule: Record<string, unknown>; severity: "hard" | "adjustable" };

const whole = (text: string | undefined, max = 10_000_000): number | null => {
  const t = (text ?? "").trim().replaceAll(",", "");
  return /^\d{1,9}$/.test(t) && Number(t) <= max ? Number(t) : null;
};
const dollars = (text: string | undefined): number | null | "bad" => {
  const t = (text ?? "").trim().replace(/^\$/, "").replaceAll(",", "");
  if (t === "") return null;
  const cents = toCents(t);
  return cents === null || cents > MAX_VALUE_CENTS ? "bad" : cents;
};
const words = (text: string | undefined) => [...new Set((text ?? "").split(/[\s,;]+/).filter(Boolean))].sort();
const MONEY = "Enter an amount like 250000 or 250000.50";

/**
 * The rows of one rule from its form fields, or the field errors. Cost sharing is two rows when a share is stated: the requirement, always
 * hard, and the share at the strictness chosen (T19-d); an award range is always adjustable (T19-a, I-2).
 */
export function rulesFromFields(kind: RequirementKind, f: Record<string, string>, severity: "hard" | "adjustable"): { rows: RuleRow[]; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const rules: Record<string, unknown>[] = [];
  switch (kind) {
    case "applicant_type": {
      const codes = words(f.codes).filter((c) => Object.hasOwn(APPLICANT_CODES, c) && c !== "25" && c !== "99"); // a staff rule names types itself
      if (codes.length === 0) errors.codes = "Choose at least one type of applicant";
      rules.push({ codes });
      break;
    }
    case "for_profit":
      if (f.for_profit !== "yes" && f.for_profit !== "no") errors.for_profit = "Choose whether the applicant must be a for-profit";
      rules.push({ for_profit: f.for_profit === "yes" });
      break;
    case "small_business_size": {
      const standard = f.standard === "sba_naics" ? "sba_naics" : "program";
      const basis = ["employees", "receipts", "either", "both"].includes(f.basis ?? "") ? f.basis! : "employees";
      const employees = basis !== "receipts";
      const receipts = basis !== "employees";
      // F-A7 (I-4): the SBA counts affiliates always (13 CFR 121.103), so its rule saves them as counted and asks nothing; a program's rule
      // says whether they count, with no default
      const rule: Record<string, unknown> = { standard, basis, include_affiliates: standard === "sba_naics" || f.include_affiliates === "yes" };
      if (standard === "program" && f.include_affiliates !== "yes" && f.include_affiliates !== "no") errors.include_affiliates = "Choose whether affiliates count toward the size";
      const period = (f.employee_period ?? "").trim().replace(/\s+/g, " ");
      const years = (f.receipts_years ?? "").trim();
      if (standard === "program" && employees) {
        const max = whole(f.max_employees);
        if (max === null || max < 1) errors.max_employees = "Enter the most employees the program allows";
        else rule.max_employees = max;
      }
      if (standard === "program" && receipts) {
        const max = dollars(f.max_receipts);
        if (max === null || max === "bad" || max < 1) errors.max_receipts = MONEY;
        else rule.max_receipts_cents = max;
      }
      if (employees && period) rule.employee_period = period.slice(0, 200);
      else if (employees && standard === "sba_naics") errors.employee_period = "Enter the period the SBA standard counts employees over";
      if (receipts && years) {
        const n = whole(years, 10);
        if (n === null || n < 1) errors.receipts_years = "Enter the years averaged, from 1 to 10";
        else rule.receipts_years = n;
      } else if (receipts && standard === "sba_naics") errors.receipts_years = "Enter how many years the SBA standard averages receipts over";
      rules.push(rule);
      break;
    }
    case "location": {
      const states = words((f.states ?? "").toUpperCase());
      const bad = states.find((s) => !(STATES as readonly string[]).includes(s));
      if (states.length === 0) errors.states = "Enter at least one state code, such as TX";
      else if (bad) errors.states = `Use state codes such as TX, OK (${bad} is not one)`;
      rules.push({ states, basis: f.basis === "service_area" ? "service_area" : "state" });
      break;
    }
    case "naics": {
      const prefixes = words(f.prefixes);
      if (prefixes.length === 0 || prefixes.some((p) => !/^\d{2,6}$/.test(p))) errors.prefixes = "Use NAICS codes of 2 to 6 digits, such as 3118";
      rules.push({ prefixes });
      break;
    }
    case "max_employees":
    case "min_years": {
      const key = kind === "max_employees" ? "max" : "years";
      const n = whole(f[key], kind === "min_years" ? 200 : undefined);
      if (n === null) errors[key] = kind === "min_years" ? "Enter whole years, from 0 to 200" : "Enter a whole number";
      rules.push({ [key]: n });
      break;
    }
    case "min_revenue":
    case "max_revenue": {
      const cents = dollars(f.amount);
      if (cents === null || cents === "bad") errors.amount = MONEY;
      rules.push({ cents });
      break;
    }
    case "certification":
    case "registration": {
      const parts = FLAG_PARTS[kind === "certification" ? "certifications" : "registrations"];
      if (!Object.hasOwn(parts, f.name ?? "")) errors.name = `Choose the ${kind}`;
      rules.push({ name: f.name });
      break;
    }
    case "cost_share": {
      rules.push({ required: true });
      const t = (f.share_pct ?? "").trim().replace(/%$/, "");
      if (t) {
        const pct = /^\d{1,4}(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
        if (!(pct > 0 && pct <= 1000)) errors.share_pct = "Enter a share above 0 and up to 1000 percent, or leave it blank";
        rules.push({ share_pct: pct });
      }
      break;
    }
    case "request_range": {
      const floor = dollars(f.floor);
      const ceiling = dollars(f.ceiling);
      if (floor === "bad") errors.floor = MONEY;
      if (ceiling === "bad") errors.ceiling = MONEY;
      if (floor === null && ceiling === null) errors.floor = "Enter the smallest award, the largest, or both";
      else if (typeof floor === "number" && typeof ceiling === "number" && ceiling < floor) errors.ceiling = "The largest award is less than the smallest";
      rules.push({ floor_cents: floor, ceiling_cents: ceiling });
      break;
    }
    case "other":
      rules.push({});
      break;
  }
  if (Object.keys(errors).length > 0) return { rows: [], errors };
  if (rules.some((rule) => !RULE_SCHEMAS[kind].safeParse(rule).success)) return { rows: [], errors: { kind: "This rule could not be read. Check its fields." } };
  // an award range never decides (T19-a, I-2); "cost sharing is required" is the hard "has matching funds" check (T19-d; fix round 1, Minor 4)
  const strictness = (rule: Record<string, unknown>) => (kind === "request_range" ? "adjustable" : rule.required === true ? "hard" : severity);
  return { rows: rules.map((rule) => ({ kind, rule, severity: strictness(rule) })), errors: {} };
}

/** Under code 25 the record's other listed codes, which an applicant rule must keep: each applicant rule holds on its own (T19-b). */
export const listedCodes = (codes: readonly string[]): string[] => (codes.includes("25") ? codes.filter((c) => c !== "25" && c !== "99").sort() : []);

/** Under only 22 or only 23 among the record's codes, what a size rule is for (T19-c); null otherwise. */
export function sizeNote(codes: readonly string[]): string | null {
  if (codes.includes("22") === codes.includes("23")) return null;
  return `This grant lists only ${codes.includes("23") ? "small businesses (code 23)" : "for-profits other than small businesses (code 22)"} among for-profits, so a size rule here defines "small" for that check.`;
}

const list = (items: readonly string[]) => items.join(", ");

/** A rule in words, as the people who approve or reject it read it. */
export function ruleSummary(kind: string, rule: unknown): string {
  const parsed = Object.hasOwn(RULE_SCHEMAS, kind) ? RULE_SCHEMAS[kind as RequirementKind].safeParse(rule) : null;
  if (!parsed?.success) return "This rule could not be read";
  const r = parsed.data as Record<string, unknown>;
  switch (kind as RequirementKind) {
    case "applicant_type":
      return `Applicants: ${(r.codes as string[]).map((c) => `${APPLICANT_CODES[c]} (${c})`).join("; ")}`;
    case "for_profit":
      return r.for_profit ? "Must be a for-profit" : "Must not be a for-profit";
    case "small_business_size": {
      const s = r as { standard: string; basis: string; max_employees?: number; max_receipts_cents?: number; employee_period?: string; receipts_years?: number; include_affiliates?: boolean };
      const parts = [
        s.max_employees !== undefined && `at most ${s.max_employees} employees${s.employee_period ? ` (${s.employee_period})` : ""}`,
        s.max_receipts_cents !== undefined && `at most ${formatMoney(s.max_receipts_cents)} in average annual receipts${s.receipts_years ? ` over ${s.receipts_years} years` : ""}`,
      ].filter(Boolean) as string[];
      const head = s.standard === "sba_naics"
        ? `SBA size standard for the customer's NAICS code, counting ${s.basis}${s.employee_period ? `, employees as ${s.employee_period}` : ""}${s.receipts_years ? `, receipts over ${s.receipts_years} years` : ""}`
        : `Program size standard: ${parts.join(s.basis === "either" ? " or " : " and ")}`;
      return `${head}${s.standard === "sba_naics" ? ", affiliates counted (13 CFR 121.103)" : s.include_affiliates ? ", affiliates counted" : ", affiliates not counted"}`;
    }
    case "location":
      return `${r.basis === "service_area" ? "Serves" : "Located in"} ${list(r.states as string[])}`;
    case "naics":
      return `NAICS code starting with ${list(r.prefixes as string[])}`;
    case "max_employees":
      return `At most ${r.max as number} employees`;
    case "min_years":
      return `At least ${r.years as number} year${r.years === 1 ? "" : "s"} in business`;
    case "min_revenue":
      return `Annual revenue of at least ${formatMoney(r.cents as number)}`;
    case "max_revenue":
      return `Annual revenue of at most ${formatMoney(r.cents as number)}`;
    case "certification":
      return FLAG_PARTS.certifications[r.name as string]!;
    case "registration":
      return FLAG_PARTS.registrations[r.name as string]!;
    case "cost_share":
      return r.share_pct !== undefined ? `Matching funds of ${r.share_pct as number}% of the amount wanted` : "Cost sharing is required";
    case "request_range": {
      const floor = r.floor_cents as number | null | undefined;
      const ceiling = r.ceiling_cents as number | null | undefined;
      return `Awards${floor != null ? ` from ${formatMoney(floor)}` : ""}${ceiling != null ? ` up to ${formatMoney(ceiling)}` : ""}`;
    }
    case "other":
      return "Judged by staff by hand";
  }
}

/**
 * Task 28c fix round 1 (ruling T28c-a, 26b M-8): the requirement review's one primary action, its next step. An owner or admin with rules
 * waiting beside a saved review decides the rules first (the first rule's Approve: GR012 refuses the review's approval before), then approves
 * the review; otherwise, and for staff, Save the review.
 */
export function decisionPrimary(s: { admin: boolean; rulesWaiting: boolean; reviewWaiting: boolean }): "rules" | "review" | "save" {
  if (!s.admin || !s.reviewWaiting) return "save";
  return s.rulesWaiting ? "rules" : "review";
}
