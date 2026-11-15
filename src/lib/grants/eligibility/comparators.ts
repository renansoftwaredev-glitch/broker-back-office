// Grant intelligence Task 19 (spec §7.1, F1): one comparator per requirement kind. Each reads its rule through its kind's schema and
// returns the outcome with words that state the requirement and the customer's fact. A missing or expired fact is `unknown`, never `met`;
// an unconfirmed one is judged but marked unconfirmed (the size check, F1, does not judge it at all). Pure: `today` is passed in.
import { z } from "zod";
import { formatMoney } from "@/lib/money";
import { APPLICANT_CODES, applicantCodesFor } from "../codes";
import { FACT_CATALOGUE, STATES, type EntityType, type FactKey } from "../facts";
import type { ProfileEntry } from "../profile";
import { ENTITY_WORDS, FLAG_PARTS } from "../wizard";
import type { NvReason, Requirement, RequirementKind, SizeRule } from "./types";

export type CompareContext = { profile: Map<FactKey, ProfileEntry>; today: string; requirements: readonly Requirement[]; textResolved: boolean };
type Words = { explanation: string; fact_id: number | null; missing: string | null; action: string | null };
// cause: the NEEDS VERIFICATION reason an unknown hard finding gives. confirmed: every fact the judgement used is confirmed.
export type Comparison = Words & ({ outcome: "unknown"; cause: NvReason; confirmed: false } | { outcome: "met" | "not_met"; cause: null; confirmed: boolean });

type Headcount = { count: number; basis: string };
type YesNo = { yes: boolean; expires_on: string | null };
type SizeStandard = { naics: string; basis: "employees" | "receipts"; limit: number; effective_on: string; source_url: string };

const label = (key: FactKey) => FACT_CATALOGUE[key].label;
const unknown = (explanation: string, cause: NvReason, missing: string | null, action: string | null, fact?: ProfileEntry): Comparison =>
  ({ outcome: "unknown", cause, confirmed: false, explanation, fact_id: fact?.factId ?? null, missing, action });
const missingFact = (key: FactKey, need: string): Comparison =>
  unknown(`${need}; not on file: ${label(key)}`, "missing_facts", label(key), `Add ${label(key)} to the customer's profile`);
const toConfirm = (fact: ProfileEntry, need: string): Comparison =>
  unknown(`${need}; ${label(fact.key)} is on file but not confirmed`, "facts_to_confirm", null, "Confirm this fact", fact);
// a rule that does not say enough to decide: the funder's words are not fully turned into rules
const ruleGap = (explanation: string, missing: string | null, action: string): Comparison => unknown(explanation, "text_unresolved", missing, action);
function judged(met: boolean, explanation: string, used: ProfileEntry[]): Extract<Comparison, { cause: null }> {
  const confirmed = used.every((f) => f.confirmed);
  return { outcome: met ? "met" : "not_met", cause: null, confirmed, explanation, fact_id: used[0]?.factId ?? null, missing: null, action: confirmed ? null : "Confirm this fact" };
}
const usd = (cents: number) => formatMoney(cents);
const list = (items: readonly string[]) => items.join(", ");

// --- applicant_type: the codes from entity_type against the allowed codes (spec §5.1, §7.1; Task 3: a partial overlap is unknown) ---
const codeWords = (codes: readonly string[]) => list(codes.map((c) => `${APPLICANT_CODES[c] ?? "Unknown code"} (${c})`));

function applicantType(r: { codes: string[] }, ctx: CompareContext): Comparison {
  const need = `Eligible applicants: ${codeWords(r.codes)}`;
  const entity = ctx.profile.get("entity_type");
  const mine = applicantCodesFor(ctx.profile);
  if (!entity || !mine) return missingFact("entity_type", need);
  const allowed = new Set(r.codes);
  const who = `this customer is ${ENTITY_WORDS[entity.value as EntityType]}`;

  let direct: Comparison | null = null; // null: no code can match an organization of type other
  if (mine.forProfit === true && allowed.has("22") !== allowed.has("23")) direct = bySize(allowed.has("23"), entity, ctx);
  else if (mine.codes[0] !== "25") {
    const hits = mine.codes.filter((c) => allowed.has(c));
    if (hits.length === mine.codes.length) direct = judged(true, `${need}; ${who}`, [entity]);
    else if (hits.length > 0) {
      direct = unknown(`${need}; ${who}, and only some kinds of it may apply`, "missing_facts",
        "Which level of government the customer is (state, county, city, special district or housing authority)", "Check which level of government the customer is against the eligible applicants", entity);
    } else direct = judged(false, `${need}; ${who}`, [entity]);
  }
  // Codes 25 and 99 send the check to the eligibility text; once a current review resolves it into rules, those rules decide. An unknown
  // (partial overlap, size) stays unknown: the text does not settle it.
  if ((direct === null || direct.outcome === "not_met") && (allowed.has("25") || allowed.has("99"))) {
    return ctx.textResolved
      ? judged(true, `${need}; ${who}, and the funder's eligibility text, resolved into the reviewed rules, decides`, [entity])
      : unknown(`${need}; ${who}, so the funder's eligibility text decides, and it is not yet resolved into rules`, "text_unresolved", null,
        "Turn each eligibility sentence into a rule, or mark it as no requirement", entity);
  }
  return direct ?? unknown(`${need}; ${who}`, "missing_facts", "A more specific type of organization", "Record a more specific type of organization, or check the eligible applicants by hand", entity);
}

// Only 23 (small businesses) or only 22 (for-profits other than small businesses): the program's approved size rule decides (F1).
function bySize(onlySmall: boolean, entity: ProfileEntry, ctx: CompareContext): Comparison {
  const head = onlySmall ? "Only small businesses may apply (code 23)" : "Only for-profits other than small businesses may apply (code 22)";
  const rule = ctx.requirements.find((q) => q.kind === "small_business_size" && q.approved);
  if (!rule) return { ...ruleGap(`${head}; the program's size standard is not identified`, "The program's size standard", "Add the program's size standard as a requirement, from the funding announcement"), fact_id: entity.factId };
  const size = compare(rule, ctx);
  if (size.outcome === "unknown") return { ...size, explanation: `${head}; ${size.explanation}` };
  const result = judged((size.outcome === "met") === onlySmall, `${head}; ${size.explanation}`, [entity]);
  return size.confirmed ? result : { ...result, confirmed: false, action: "Confirm this fact" };
}

// --- small_business_size (F1): confirmed facts only, affiliates added when they count, nothing assumed ---
const SizeSchema = z.object({
  standard: z.enum(["program", "sba_naics"]), basis: z.enum(["employees", "receipts", "either", "both"]),
  max_employees: z.number().int().positive().optional(), max_receipts_cents: z.number().int().positive().optional(),
  employee_period: z.string().max(200).optional(), receipts_years: z.number().int().min(1).max(10).optional(), include_affiliates: z.boolean(),
}).refine((r) => r.standard === "sba_naics"
  || ((r.basis === "receipts" || r.max_employees !== undefined) && (r.basis === "employees" || r.max_receipts_cents !== undefined))) satisfies z.ZodType<SizeRule>;

// a confirmed fact, or the unknown its absence or its unconfirmed state gives
function strict(ctx: CompareContext, key: FactKey, need: string): ProfileEntry | Comparison {
  const fact = ctx.profile.get(key);
  return !fact ? missingFact(key, need) : fact.confirmed ? fact : toConfirm(fact, need);
}
const isGap = (x: ProfileEntry | Comparison): x is Comparison => "outcome" in x;

function size(r: SizeRule, ctx: CompareContext): Comparison {
  if (r.standard === "sba_naics") {
    const need = "Needs the SBA size standard for this customer's NAICS code";
    const std = strict(ctx, "size_standard", need);
    if (isGap(std)) return std;
    const naics = strict(ctx, "naics", need);
    if (isGap(naics)) return naics;
    const s = std.value as SizeStandard;
    if (s.naics !== naics.value) {
      return unknown(`The size standard on file is for NAICS ${s.naics}; this customer's NAICS code is ${naics.value as string}`, "missing_facts",
        `The SBA size standard for NAICS ${naics.value as string}`, `Look up and cite the SBA size standard for NAICS ${naics.value as string}`, std);
    }
    if (s.effective_on > ctx.today) {
      return unknown(`The size standard on file takes effect on ${s.effective_on}`, "missing_facts", "The SBA size standard in effect today", "Look up and cite the size standard in effect today", std);
    }
    // the cited SBA standard sets the basis and the limit for this NAICS
    return limit(s.basis, s.limit, `SBA size standard for NAICS ${s.naics} (${s.source_url})`, r, ctx, [std, naics]);
  }
  if (r.basis === "employees" || r.basis === "receipts") return limit(r.basis, (r.basis === "employees" ? r.max_employees : r.max_receipts_cents)!, "Program size standard", r, ctx, []);
  const parts = [limit("employees", r.max_employees!, "Program size standard", r, ctx, []), limit("receipts", r.max_receipts_cents!, "Program size standard", r, ctx, [])];
  // both: one failed limit decides; either: one limit met decides
  const decisive = parts.find((p) => p.outcome === (r.basis === "both" ? "not_met" : "met"));
  const head = r.basis === "both" ? "Counts employees and receipts" : "Counts employees or receipts";
  const pick = decisive ?? parts.find((p) => p.outcome === "unknown");
  return pick ? { ...pick, explanation: `${head}: ${pick.explanation}` } : { ...parts[0]!, explanation: `${head}: ${parts.map((p) => p.explanation).join("; ")}` };
}

function limit(basis: "employees" | "receipts", max: number, standard: string, r: SizeRule, ctx: CompareContext, used: ProfileEntry[]): Comparison {
  const employees = basis === "employees";
  const amount = (n: number) => (employees ? `${n} employees` : usd(n));
  const need = `${standard}: at most ${employees ? `${max} employees${r.employee_period ? ` (${r.employee_period})` : ""}` : `${usd(max)} in average annual receipts`}${r.include_affiliates ? ", affiliates counted" : ""}`;
  const own = strict(ctx, employees ? "employees" : "average_annual_receipts", need);
  if (isGap(own)) return own;
  let total: number;
  let words: string;
  if (employees) {
    const v = own.value as Headcount;
    total = v.count;
    words = `${v.count} employees (${v.basis})`;
  } else {
    const v = own.value as { cents: number; years: number[] };
    if (r.receipts_years !== undefined && v.years.length !== r.receipts_years) {
      return unknown(`${need}, averaged over ${r.receipts_years} years; the figure on file covers ${v.years.length}`, "missing_facts",
        `Average annual receipts over ${r.receipts_years} years`, "Update average annual receipts", own);
    }
    total = v.cents;
    words = `${usd(v.cents)} average annual receipts (${list(v.years.map(String))})`;
  }
  const facts = [own, ...used];
  if (r.include_affiliates) {
    const has = strict(ctx, "has_affiliates", need);
    if (isGap(has)) return has;
    facts.push(has);
    if (has.value === true) {
      const aff = strict(ctx, employees ? "affiliate_employees" : "affiliate_receipts", need);
      if (isGap(aff)) return aff;
      facts.push(aff);
      const add = employees ? (aff.value as Headcount).count : (aff.value as number);
      total += add;
      words += ` plus ${amount(add)} at affiliates (${amount(total)} in all)`;
    } else words += ", with no affiliates";
  }
  return judged(total <= max, `${need}; this customer has ${words}`, facts);
}

// --- the other kinds ---
function plain(ctx: CompareContext, key: FactKey, need: string): ProfileEntry | Comparison {
  return ctx.profile.get(key) ?? missingFact(key, need);
}

function forProfit(r: { for_profit: boolean }, ctx: CompareContext): Comparison {
  const need = r.for_profit ? "Needs a for-profit organization" : "Needs an organization that is not a for-profit";
  const entity = ctx.profile.get("entity_type");
  const mine = applicantCodesFor(ctx.profile);
  if (!entity || !mine) return missingFact("entity_type", need);
  const who = `this customer is ${ENTITY_WORDS[entity.value as EntityType]}`;
  if (mine.forProfit === null) return unknown(`${need}; ${who}, so whether it is a for-profit is not known`, "missing_facts", "Whether the organization is a for-profit", "Record a more specific type of organization", entity);
  return judged(mine.forProfit === r.for_profit, `${need}; ${who}`, [entity]);
}

function location(r: { states: string[]; basis: "state" | "service_area" }, ctx: CompareContext): Comparison {
  if (r.basis === "service_area") {
    const need = `Needs to serve ${list(r.states)}`;
    const area = plain(ctx, "service_area", need);
    if (isGap(area)) return area;
    const v = area.value as "national" | string[];
    return judged(v === "national" || v.some((s) => r.states.includes(s)), `${need}; this customer serves ${v === "national" ? "the whole country" : list(v)}`, [area]);
  }
  const need = `Needs to be located in ${list(r.states)}`;
  const state = plain(ctx, "state", need);
  if (isGap(state)) return state;
  return judged(r.states.includes(state.value as string), `${need}; this customer is in ${state.value as string}`, [state]);
}

function naics(r: { prefixes: string[] }, ctx: CompareContext): Comparison {
  const need = `Needs a NAICS code starting with ${list(r.prefixes)}`;
  const fact = plain(ctx, "naics", need);
  if (isGap(fact)) return fact;
  const code = fact.value as string;
  const met = r.prefixes.some((p) => code.startsWith(p));
  if (!met && r.prefixes.some((p) => p.startsWith(code))) {
    return unknown(`${need}; the code on file, ${code}, is too short to tell`, "missing_facts", "The customer's full 6-digit NAICS code", "Add the customer's full 6-digit NAICS code", fact);
  }
  return judged(met, `${need}; this customer's NAICS code is ${code}`, [fact]);
}

function maxEmployees(r: { max: number }, ctx: CompareContext): Comparison {
  const need = `Needs at most ${r.max} employees`;
  const fact = plain(ctx, "employees", need);
  if (isGap(fact)) return fact;
  const v = fact.value as Headcount;
  return judged(v.count <= r.max, `${need}; this customer has ${v.count} (${v.basis})`, [fact]);
}

// whole years from `from` to `to`, both YYYY-MM-DD
const fullYears = (from: string, to: string) => Number(to.slice(0, 4)) - Number(from.slice(0, 4)) - (to.slice(5) < from.slice(5) ? 1 : 0);

function minYears(r: { years: number }, ctx: CompareContext): Comparison {
  const need = `Needs ${r.years} year${r.years === 1 ? "" : "s"} in business`;
  const fact = plain(ctx, "founded_on", need);
  if (isGap(fact)) return fact;
  const years = fullYears(fact.value as string, ctx.today);
  return judged(years >= r.years, `${need}; this customer was founded ${fact.value as string} (${years} year${years === 1 ? "" : "s"})`, [fact]);
}

function revenue(atLeast: boolean) {
  return (r: { cents: number }, ctx: CompareContext): Comparison => {
    const need = `Needs annual revenue of ${atLeast ? "at least" : "at most"} ${usd(r.cents)}`;
    const fact = plain(ctx, "annual_revenue", need);
    if (isGap(fact)) return fact;
    const v = fact.value as { cents: number; fiscal_year: number };
    return judged(atLeast ? v.cents >= r.cents : v.cents <= r.cents, `${need}; this customer reported ${usd(v.cents)} for fiscal year ${v.fiscal_year}`, [fact]);
  };
}

function flag(key: "certifications" | "registrations") {
  return (r: { name: string }, ctx: CompareContext): Comparison => {
    const words = FLAG_PARTS[key][r.name]!;
    const need = `Needs: ${words}`;
    const fact = plain(ctx, key, need);
    if (isGap(fact)) return fact;
    const part = (fact.value as Record<string, YesNo | undefined>)[r.name];
    if (!part) return unknown(`${need}; not on file`, "missing_facts", words, `Record whether the customer is ${words.toLowerCase()}`, fact);
    if (part.yes && part.expires_on !== null && part.expires_on < ctx.today) {
      return unknown(`${need}; the one on file expired on ${part.expires_on}`, "missing_facts", `${words}, current`, "Update it with its new expiry date", fact);
    }
    return judged(part.yes, `${need}. On file: ${part.yes ? `yes${part.expires_on ? `, until ${part.expires_on}` : ""}` : "no"}`, [fact]);
  };
}

function costShare(r: { share_pct?: number }, ctx: CompareContext): Comparison {
  if (r.share_pct === undefined) {
    // an official field says only that a match is required: an approved rule that states the share decides
    const stated = ctx.requirements.find((q) => q.kind === "cost_share" && q.approved && typeof (q.rule as { share_pct?: unknown })?.share_pct === "number");
    if (!stated) return ruleGap("Cost sharing is required; the share the funder requires is not identified", "The required matching share", "Add the matching share as a requirement, from the funding announcement");
    const share = compare(stated, ctx);
    return { ...share, explanation: `Cost sharing is required. ${share.explanation}` };
  }
  const need = `Needs matching funds of ${r.share_pct}% of the amount wanted`;
  const wanted = plain(ctx, "desired_amount", need);
  if (isGap(wanted)) return wanted;
  const matching = plain(ctx, "matching_funds", need);
  if (isGap(matching)) return matching;
  const required = Math.ceil(((wanted.value as number) * r.share_pct) / 100);
  return judged((matching.value as number) >= required,
    `${need} (${usd(required)} on ${usd(wanted.value as number)}); this customer has ${usd(matching.value as number)} available`, [matching, wanted]);
}

function requestRange(r: { floor_cents?: number | null; ceiling_cents?: number | null }, ctx: CompareContext): Comparison {
  const floor = r.floor_cents ?? null;
  const ceiling = r.ceiling_cents ?? null;
  const need = `Awards ${floor !== null ? `from ${usd(floor)}` : ""}${floor !== null && ceiling !== null ? " " : ""}${ceiling !== null ? `up to ${usd(ceiling)}` : ""}`;
  const wanted = plain(ctx, "desired_amount", need);
  if (isGap(wanted)) return wanted;
  const v = wanted.value as number;
  return judged((floor === null || v >= floor) && (ceiling === null || v <= ceiling), `${need}; this customer wants ${usd(v)}`, [wanted]);
}

// Staff judge it by hand and store the judgement as a confirmed fact (spec §7.1); until that reaches the engine it stays unknown.
const other = (): Comparison => unknown("Staff judge this requirement by hand against the customer's facts", "missing_facts",
  "A staff judgement of this requirement, citing the fact it rests on", "Judge this requirement and record the judgement as a confirmed fact");

const cents = z.number().int().min(0);
const flagName = (key: "certifications" | "registrations") => z.enum(Object.keys(FLAG_PARTS[key]) as [string, ...string[]]);
const kind = <S extends z.ZodType>(schema: S, check: (rule: z.infer<S>, ctx: CompareContext) => Comparison) => (raw: unknown, ctx: CompareContext): Comparison => {
  const parsed = schema.safeParse(raw);
  return parsed.success ? check(parsed.data, ctx) : ruleGap("This rule could not be read", null, "Correct this rule's parameters");
};

const CHECKS: Record<RequirementKind, (rule: unknown, ctx: CompareContext) => Comparison> = {
  applicant_type: kind(z.object({ codes: z.array(z.string().regex(/^\d{2}$/)).min(1) }), applicantType),
  small_business_size: kind(SizeSchema, size),
  for_profit: kind(z.object({ for_profit: z.boolean() }), forProfit),
  location: kind(z.object({ states: z.array(z.enum(STATES)).min(1), basis: z.enum(["state", "service_area"]).default("state") }), location),
  naics: kind(z.object({ prefixes: z.array(z.string().regex(/^[0-9]{2,6}$/)).min(1) }), naics),
  max_employees: kind(z.object({ max: z.number().int().min(0) }), maxEmployees),
  min_years: kind(z.object({ years: z.number().int().min(0).max(200) }), minYears),
  min_revenue: kind(z.object({ cents }), revenue(true)),
  max_revenue: kind(z.object({ cents }), revenue(false)),
  certification: kind(z.object({ name: flagName("certifications") }), flag("certifications")),
  registration: kind(z.object({ name: flagName("registrations") }), flag("registrations")),
  cost_share: kind(z.object({ required: z.literal(true).optional(), share_pct: z.number().positive().max(1000).optional() }), costShare),
  request_range: kind(z.object({ floor_cents: cents.nullish(), ceiling_cents: cents.nullish() }).refine((r) => r.floor_cents != null || r.ceiling_cents != null), requestRange),
  other: kind(z.object({}), other),
};

export function compare(req: Requirement, ctx: CompareContext): Comparison {
  return Object.hasOwn(CHECKS, req.kind) ? CHECKS[req.kind](req.rule, ctx) : ruleGap("This kind of rule is not known", null, "Correct this rule's kind");
}
