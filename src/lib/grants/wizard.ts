// Grant intelligence Task 10 (spec §9.2, §4.2.1; rulings T10-a, T10-c, T10-d): the onboarding wizard. Its five steps; for each fact key the
// kind of input it is asked with; the form's text read as the key's typed value and a saved value written back as form text (the two are
// exact inverses, so showing a saved answer never makes it look changed); the words a value is shown in; and which answers write a fact.
// Pure and client-safe: the form reads answers with it and the server action checks them with the catalogue's schemas.
import { formatMoney, dollarsText, toCents } from "@/lib/money";
import { ENTITY_TYPES, type EntityType, FACT_CATALOGUE, type FactKey, type WizardStep } from "./facts";
import type { ProfileEntry } from "./profile";

export type StepKey = WizardStep | "documents";
// path: under the workspace's address. Step 5 is the Documents tab itself (T10-c), so it asks nothing here.
export type Step = { key: StepKey; words: string; path: string; keys: FactKey[] };

const STEP_WORDS: Record<StepKey, string> = {
  organization: "Organization",
  financial: "Financial and operational",
  goals: "Funding goals",
  capacity: "Eligibility and capacity",
  documents: "Documents",
};
export const FACT_STEPS = ["organization", "financial", "goals", "capacity"] as const satisfies readonly WizardStep[];

// T10-d: every catalogue key is asked, because none holds an ID number (spec §4.2.1): registrations and certifications are yes or no with
// a date, naics is an industry code and size_standard a published limit. A key that could hold one is never added to the catalogue.
export function wizardSteps(): Step[] {
  const keys = Object.keys(FACT_CATALOGUE) as FactKey[];
  return [...FACT_STEPS, "documents" as const].map((key) => ({
    key,
    words: STEP_WORDS[key],
    path: key === "documents" ? "/documents" : `/onboarding/${key}`,
    keys: keys.filter((k) => FACT_CATALOGUE[k].step === key),
  }));
}

export const isFactStep = (step: string): step is WizardStep => (FACT_STEPS as readonly string[]).includes(step);

// ---------------------------------------------------------------- the inputs

export type FieldKind = "short" | "text" | "entity" | "state" | "states" | "naics" | "day" | "url" | "money" | "revenue" | "receipts" | "headcount" | "yesno" | "flags" | "size";

export const FIELDS: Record<FactKey, { kind: FieldKind; hint?: string }> = {
  legal_name: { kind: "short", hint: "As registered with the state." },
  entity_type: { kind: "entity" },
  state: { kind: "state", hint: "Where the organization is based." },
  city: { kind: "short" },
  service_area: { kind: "states", hint: "The state codes it serves, such as TX, OK, or the word national." },
  naics: { kind: "naics", hint: "The primary industry code, 2 to 6 digits." },
  founded_on: { kind: "day" },
  website: { kind: "url" },
  activities: { kind: "text" },
  annual_revenue: { kind: "revenue" },
  average_annual_receipts: { kind: "receipts", hint: "For an SBA size check: the average over the years the program names." },
  employees: { kind: "headcount" },
  has_affiliates: { kind: "yesno", hint: "Companies that control it, or that it controls or shares owners with." },
  affiliate_employees: { kind: "headcount" },
  affiliate_receipts: { kind: "money" },
  budget_capacity: { kind: "text", hint: "What the organization can spend before a grant reimburses it." },
  matching_funds: { kind: "money", hint: "The cash it has for a cost share." },
  financial_history: { kind: "text" },
  existing_funding: { kind: "text", hint: "Loans, grants or investment it has now." },
  desired_amount: { kind: "money" },
  intended_use: { kind: "text" },
  project_summary: { kind: "text" },
  project_start: { kind: "day" },
  project_end: { kind: "day" },
  expected_outcomes: { kind: "text" },
  beneficiaries: { kind: "text" },
  impact: { kind: "text" },
  registrations: { kind: "flags", hint: "Yes or no, and the date each one ends." },
  certifications: { kind: "flags", hint: "Yes or no, and the date each one ends." },
  size_standard: { kind: "size", hint: "Look up the SBA size standard for the primary NAICS code and cite its page." },
  past_grants: { kind: "text" },
  staff_experience: { kind: "text" },
  prior_outcomes: { kind: "text" },
  resources: { kind: "text", hint: "People, equipment and partners the project can use." },
};

export const ENTITY_WORDS: Record<EntityType, string> = {
  sole_prop: "Sole proprietorship",
  llc: "LLC",
  s_corp: "S corp",
  c_corp: "C corp",
  partnership: "Partnership",
  cooperative: "Cooperative",
  nonprofit_501c3: "Nonprofit, 501(c)(3)",
  nonprofit_other: "Nonprofit, other",
  tribal_government: "Tribal government",
  tribal_org: "Tribal organization",
  government: "State or local government",
  school_district: "School district",
  college_public: "College, public",
  college_private: "College, private",
  individual: "Individual",
  other: "Other",
};

// Task 22: the counting periods a head count's "What it counts" and a size rule's period both offer; the size check compares the two by
// their words (rulings T19-f, T19-g), so the same choices on both forms make them match
export const COUNT_PERIODS = ["Average of the last 24 months", "Average of the last 12 months", "Count on the day of application"] as const;

// The parts of the two yes-or-no keys, as facts.ts's schemas name them, with their words.
export const FLAG_PARTS: Record<"registrations" | "certifications", Record<string, string>> = {
  registrations: { sam_gov: "Active in SAM.gov", grants_gov: "Registered in Grants.gov", state_good_standing: "In good standing with the state" },
  certifications: {
    woman_owned: "Woman-owned",
    minority_owned: "Minority-owned",
    veteran_owned: "Veteran-owned",
    service_disabled_veteran_owned: "Service-disabled veteran-owned",
    sba_8a: "SBA 8(a)",
    hubzone: "HUBZone",
    dbe: "DBE",
  },
};

// The words of a value the key's schema refuses, by input kind (the action's field error).
export const FIELD_ERRORS: Record<FieldKind, string> = {
  short: "Use 200 characters or fewer",
  text: "Use 4,000 characters or fewer",
  entity: "Choose one from the list",
  state: "Choose one from the list",
  states: "Enter state codes such as TX, OK, or the word national",
  naics: "Enter the NAICS code: 2 to 6 digits",
  day: "Enter a date",
  url: "Enter a web address starting with https:// or http://",
  money: "Enter an amount in dollars, such as 25000",
  revenue: "Enter the amount in dollars and the year the fiscal year ends in",
  receipts: "Enter the average in dollars and the years it covers, such as 2023, 2024, 2025",
  headcount: "Enter a whole number and what it counts",
  yesno: "Choose Yes or No",
  flags: "Choose Yes or No for each one you date, and use real dates",
  size: "Enter the 6-digit NAICS code, the basis, the limit, the date it took effect and an https link to its source",
};

// ---------------------------------------------------------------- form text and typed values

type Rec = Record<string, unknown>;
const list = (text: string) => text.split(/[\s,;]+/).filter(Boolean);
// Text that is not a number or an amount stays as typed, so the key's schema refuses it (and the action says so at the field).
const whole = (text: string): unknown => (/^\d{1,3}(,\d{3})+$|^\d+$/.test(text) ? Number(text.replaceAll(",", "")) : text);
const dollars = (text: string): unknown => toCents(text.replace(/^\$/, "").replaceAll(",", "")) ?? text;
const yes = (text: string): unknown => (text === "yes" ? true : text === "no" ? false : text);
const partsOf = (key: FactKey) => Object.keys(FLAG_PARTS[key as keyof typeof FLAG_PARTS]);

// The answer to `key` from the form, by input name (`get` gives "" for a missing one): null when every input is blank.
export function readAnswer(key: FactKey, get: (name: string) => string): unknown {
  const at = (part?: string) => get(part ? `${key}.${part}` : key).trim();
  const one = at();
  switch (FIELDS[key].kind) {
    case "short": case "entity": case "state": case "naics": case "day": case "url":
      return one || null;
    case "text":
      return one.replace(/\r\n?/g, "\n") || null;
    case "states":
      return !one ? null : one.toLowerCase() === "national" ? "national" : [...new Set(list(one.toUpperCase()))];
    case "money":
      return one ? dollars(one) : null;
    case "yesno":
      return one ? yes(one) : null;
    case "revenue": {
      const [amount, year] = [at("amount"), at("fiscal_year")];
      return amount || year ? { cents: dollars(amount), fiscal_year: whole(year) } : null;
    }
    case "receipts": {
      const [amount, years] = [at("amount"), at("years")];
      return amount || years ? { cents: dollars(amount), years: list(years).map(whole) } : null;
    }
    case "headcount": {
      const [count, basis] = [at("count"), at("basis")];
      return count || basis ? { count: whole(count), basis } : null;
    }
    case "flags": {
      const answered: Rec = {};
      for (const part of partsOf(key)) {
        const [answer, ends] = [at(part), at(`${part}.expires_on`)];
        if (answer || ends) answered[part] = { yes: yes(answer), expires_on: ends || null };
      }
      return Object.keys(answered).length > 0 ? answered : null;
    }
    case "size": {
      const parts = { naics: at("naics"), basis: at("basis"), limit: at("limit"), effective_on: at("effective_on"), source_url: at("source_url") };
      if (Object.values(parts).every((part) => !part)) return null;
      return { ...parts, limit: parts.basis === "receipts" ? dollars(parts.limit) : whole(parts.limit) };
    }
  }
}

// A saved value (valid for its key) as the form's text, by input name: readAnswer's inverse.
export function formValues(key: FactKey, value: unknown): Record<string, string> {
  const v = value as Rec;
  const name = (part: string) => `${key}.${part}`;
  switch (FIELDS[key].kind) {
    case "short": case "text": case "entity": case "state": case "naics": case "day": case "url":
      return { [key]: String(value) };
    case "states":
      return { [key]: value === "national" ? "national" : (value as string[]).join(", ") };
    case "money":
      return { [key]: dollarsText(value as number) };
    case "yesno":
      return { [key]: value ? "yes" : "no" };
    case "revenue":
      return { [name("amount")]: dollarsText(v.cents as number), [name("fiscal_year")]: String(v.fiscal_year) };
    case "receipts":
      return { [name("amount")]: dollarsText(v.cents as number), [name("years")]: (v.years as number[]).join(", ") };
    case "headcount":
      return { [name("count")]: String(v.count), [name("basis")]: String(v.basis) };
    case "flags":
      return Object.fromEntries(
        Object.entries(v).flatMap(([part, answer]) => {
          const a = answer as { yes: boolean; expires_on: string | null };
          return [[name(part), a.yes ? "yes" : "no"], [name(`${part}.expires_on`), a.expires_on ?? ""]];
        }),
      );
    case "size":
      return {
        [name("naics")]: String(v.naics),
        [name("basis")]: String(v.basis),
        [name("limit")]: v.basis === "receipts" ? dollarsText(v.limit as number) : String(v.limit),
        [name("effective_on")]: String(v.effective_on),
        [name("source_url")]: String(v.source_url),
      };
  }
}

// The value in words (the evidence library, and the claim of a staff entry). A value its key's schema refuses is never shown as a fact.
export function showValue(key: FactKey, value: unknown): string {
  const parsed = FACT_CATALOGUE[key].schema.safeParse(value);
  if (!parsed.success) return "Not a valid value";
  const v = parsed.data as Rec;
  switch (FIELDS[key].kind) {
    case "entity":
      return ENTITY_WORDS[parsed.data as EntityType];
    case "states":
      return parsed.data === "national" ? "National" : (parsed.data as string[]).join(", ");
    case "money":
      return formatMoney(parsed.data as number);
    case "yesno":
      return parsed.data ? "Yes" : "No";
    case "revenue":
      return `${formatMoney(v.cents as number)} in fiscal year ${v.fiscal_year}`;
    case "receipts":
      return `${formatMoney(v.cents as number)} a year on average over ${(v.years as number[]).join(", ")}`;
    case "headcount":
      return `${v.count} (${v.basis})`;
    case "flags": {
      const words = FLAG_PARTS[key as keyof typeof FLAG_PARTS];
      return Object.entries(v)
        .map(([part, answer]) => {
          const a = answer as { yes: boolean; expires_on: string | null };
          return `${words[part]}: ${a.yes ? "yes" : "no"}${a.expires_on ? `, until ${a.expires_on}` : ""}`;
        })
        .join("; ");
    }
    case "size": {
      const limit = v.basis === "receipts" ? `${formatMoney(v.limit as number)} in receipts` : `${v.limit} employees`;
      return `NAICS ${v.naics}: up to ${limit}, effective ${v.effective_on} (${v.source_url})`;
    }
    default:
      return String(parsed.data);
  }
}

// A staff entry's claim: the question and its answer in one line, at most 1,000 characters (grant_facts.claim).
export function claimFor(key: FactKey, value: unknown): string {
  const claim = `${FACT_CATALOGUE[key].label}: ${showValue(key, value).replace(/\s+/g, " ")}`;
  return claim.length > 1000 ? `${claim.slice(0, 999)}…` : claim;
}

// ---------------------------------------------------------------- which answers write

export type Answer = { value: unknown; confirmed?: boolean; note?: string };
// add: a key with no fact yet (grant_fact_add, a staff entry); edit: a changed value (grant_fact_edit, which supersedes the saved fact);
// confirm: Confirmed ticked on an unchanged, unconfirmed answer (grant_fact_confirm). `confirmed`: what is written. A new or changed answer
// is confirmed when ticked, and a changed one also when the saved fact is confirmed, since a confirmed answer is only replaced by a checked
// one (ruling T10-g; `savedConfirmed` says so).
export type Change = {
  key: FactKey;
  kind: "add" | "edit" | "confirm";
  factId: number | null;
  value: unknown;
  confirmed: boolean;
  note: string;
  savedConfirmed: boolean;
};

// Key order does not make two values differ.
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Rec).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );

// The answers that change the profile, in the catalogue's order. A blank answer writes nothing (a saved fact is rejected in Evidence), and
// so does an unchanged value, unless it is ticked Confirmed while its fact is not.
export function diffAnswers(profile: ReadonlyMap<FactKey, ProfileEntry>, answers: Partial<Record<FactKey, Answer>>): Change[] {
  const changes: Change[] = [];
  for (const key of Object.keys(FACT_CATALOGUE) as FactKey[]) {
    const answer = answers[key];
    if (!answer || answer.value === null || answer.value === undefined) continue;
    const saved = profile.get(key);
    const base = { key, value: answer.value, confirmed: answer.confirmed === true, note: answer.note?.trim() ?? "", savedConfirmed: saved?.confirmed === true };
    if (!saved) changes.push({ ...base, kind: "add", factId: null });
    else if (canonical(saved.value) !== canonical(answer.value)) changes.push({ ...base, kind: "edit", factId: saved.factId, confirmed: base.confirmed || saved.confirmed });
    else if (base.confirmed && !saved.confirmed) changes.push({ ...base, kind: "confirm", factId: saved.factId });
  }
  return changes;
}

export const NOTE_NEEDED = "Say how you checked it, such as against the 2025 tax return";
const EDIT_NOTE_NEEDED = "Say how you checked the new answer. It replaces a confirmed one, so it is saved as confirmed by you";

// Whatever is written confirmed needs its note: the field errors, by "<key>.note".
export function noteErrors(changes: readonly Change[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const change of changes) {
    if (change.confirmed && !change.note) errors[`${change.key}.note`] = change.kind === "edit" && change.savedConfirmed ? EDIT_NOTE_NEEDED : NOTE_NEEDED;
  }
  return errors;
}

export const ENTITY_OPTIONS = ENTITY_TYPES.map((type) => ({ value: type, words: ENTITY_WORDS[type] }));
