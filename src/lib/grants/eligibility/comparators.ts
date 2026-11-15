// Grant intelligence Task 19 (spec §7.1, F1): one comparator per requirement kind. Each reads its rule through its kind's schema and
// returns the outcome with words that state the requirement and the customer's fact. A missing, unconfirmed or expired fact is never
// `met`: missing and expired are `unknown`, unconfirmed is `unknown` unless the comparison fails, which is shown as `not_met` with
// "Confirm this fact" (fix round 1, I-1). The size check (F1) does not judge an unconfirmed input at all. Pure: `today` is passed in.
import { z } from "zod";
import { formatMoney } from "@/lib/money";
import { APPLICANT_CODES, applicantCodesFor } from "../codes";
import { FACT_CATALOGUE, STATES, type EntityType, type FactKey } from "../facts";
import type { ProfileEntry } from "../profile";
import { ENTITY_WORDS, FLAG_PARTS } from "../wizard";
import type { Judgement, NvReason, Requirement, RequirementKind, SizeRule } from "./types";

// requirements: every rule of the check, sorted by id (checkEligibility sorts them), so linked rules never depend on input order
// recordCodes: the record's own applicant codes (Grants.gov codes, §5.1)
// judgements: the staff judgements of `other` rules, by requirement id (ruling T23-e)
export type CompareContext = {
  profile: Map<FactKey, ProfileEntry>; today: string; requirements: readonly Requirement[]; textResolved: boolean; recordCodes: readonly string[];
  judgements?: ReadonlyMap<number, Judgement>;
};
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
// a rule that does not say enough to decide: the funder's words are not fully turned into rules (agency work)
const ruleGap = (explanation: string, missing: string | null, action: string): Comparison => unknown(explanation, "text_unresolved", missing, action);
function judged(met: boolean, explanation: string, used: ProfileEntry[]): Comparison {
  const confirmed = used.every((f) => f.confirmed);
  if (met && !confirmed) return unknown(`${explanation} (not confirmed yet)`, "facts_to_confirm", null, "Confirm this fact", used.find((f) => !f.confirmed));
  return { outcome: met ? "met" : "not_met", cause: null, confirmed, explanation, fact_id: used[0]?.factId ?? null, missing: null, action: confirmed ? null : "Confirm this fact" };
}
// Several linked rules that must all hold: a miss decides, then an unknown, else all are met.
function allOf(results: Comparison[]): Comparison {
  return results.find((r) => r.outcome === "not_met") ?? results.find((r) => r.outcome === "unknown")
    ?? { ...results[0]!, explanation: results.map((r) => r.explanation).join("; ") };
}
const usd = (cents: number) => formatMoney(cents);
const list = (items: readonly string[]) => items.join(", ");

// --- applicant_type: the codes from entity_type against the allowed codes (spec §5.1, §7.1; Task 3: a partial overlap is unknown) ---
const codeWords = (codes: readonly string[]) => list(codes.map((c) => `${APPLICANT_CODES[c] ?? "Unknown code"} (${c})`));
const CodesSchema = z.object({ codes: z.array(z.string().regex(/^\d{2}$/)).min(1) });

// The customer against the listed codes, leaving 25 and 99 aside; null for an organization of type other, which no code names.
function byCodes(codes: readonly string[], entity: ProfileEntry, mine: { codes: string[]; forProfit: boolean | null }, ctx: CompareContext): Comparison | null {
  const allowed = new Set(codes);
  const need = `Eligible applicants: ${codeWords(codes)}`;
  const who = `this customer's type is ${ENTITY_WORDS[entity.value as EntityType]}`;
  if (mine.forProfit === true && allowed.has("22") !== allowed.has("23")) return bySize(allowed.has("23"), entity, ctx);
  if (mine.codes[0] === "25") return null;
  const hits = mine.codes.filter((c) => allowed.has(c));
  if (hits.length === mine.codes.length) return judged(true, `${need}; ${who}`, [entity]);
  if (hits.length > 0) {
    return unknown(`${need}; ${who}, and only some kinds of it may apply`, "missing_facts",
      "Which level of government the customer is (state, county, city, special district or housing authority)", "Check which level of government the customer is against the eligible applicants", entity);
  }
  return judged(false, `${need}; ${who}`, [entity]);
}

const notNamed = (need: string, who: string, entity: ProfileEntry) =>
  unknown(`${need}; ${who}`, "missing_facts", "A more specific type of organization", "Record a more specific type of organization, or check the eligible applicants by hand", entity);

function applicantType(r: { codes: string[] }, ctx: CompareContext): Comparison {
  const need = `Eligible applicants: ${codeWords(r.codes)}`;
  const entity = ctx.profile.get("entity_type");
  const mine = applicantCodesFor(ctx.profile);
  if (!entity || !mine) return missingFact("entity_type", need);
  const who = `this customer's type is ${ENTITY_WORDS[entity.value as EntityType]}`;
  const direct = byCodes(r.codes, entity, mine, ctx);
  // Codes 25 and 99 send the check to the eligibility text, for a customer the listed codes do not cover. An unknown (partial overlap,
  // size) stays unknown: the text does not settle it.
  if (direct !== null && direct.outcome !== "not_met") return direct;
  if (r.codes.includes("99")) {
    // unrestricted: anyone the resolved text does not restrict
    return ctx.textResolved
      ? judged(true, `${need}; ${who}, and the funder's eligibility text, resolved into the reviewed rules, does not restrict it`, [entity])
      : unknown(`${need}; ${who}, so the funder's eligibility text decides, and it is not yet resolved into rules`, "text_unresolved", null,
        "Turn each eligibility sentence into a rule, or mark it as no requirement", entity);
  }
  if (!r.codes.includes("25")) {
    // T19-e, NI2-1: on a record with code 25, a rule that leaves out some of the record's listed codes is incomplete; it cannot fail a
    // customer the listed codes admit or may admit (any result but not_met, an unknown included)
    const listed = ctx.recordCodes.filter((c) => c !== "25" && c !== "99");
    const cover = listed.length > 0 ? byCodes(listed, entity, mine, ctx) : null;
    if (ctx.recordCodes.includes("25") && listed.some((c) => !r.codes.includes(c)) && cover !== null && cover.outcome !== "not_met") {
      return unknown(`${need}; ${who}, which the grant's listed codes admit or may admit, but this rule leaves out some of those codes, so it is incomplete`, "text_unresolved", null,
        "Restate this rule with every listed code plus the types the eligibility text names", entity);
    }
    return direct ?? notNamed(need, who, entity);
  }
  // Others (C-1): admitted only by an approved hard applicant rule that lists types itself (no 25 or 99). A sentence marked
  // "no requirement" admits nobody.
  const lists = ctx.requirements.flatMap((q) => {
    const parsed = q.kind === "applicant_type" && q.approved && q.severity === "hard" ? CodesSchema.safeParse(q.rule) : null;
    return parsed?.success && !parsed.data.codes.some((c) => c === "25" || c === "99") ? [parsed.data.codes] : [];
  });
  if (lists.length === 0) {
    return ctx.textResolved
      ? unknown(`${need}; ${who}, and the funder's eligibility text, as reviewed, does not name this type of applicant`, "text_unresolved", null,
        "Add an applicant rule listing every type of applicant the grant admits, including those its eligibility text names", entity)
      : unknown(`${need}; ${who}, so the funder's eligibility text decides, and it is not yet resolved into rules`, "text_unresolved", null,
        "Turn each eligibility sentence into a rule, or mark it as no requirement", entity);
  }
  const named = allOf(lists.map((codes) => byCodes(codes, entity, mine, ctx) ?? notNamed(`Eligible applicants: ${codeWords(codes)}`, who, entity)));
  return { ...named, explanation: `${need}; the reviewed applicant rule decides: ${named.explanation}` };
}

// Only 23 (small businesses) or only 22 (for-profits other than small businesses): every approved size rule, of either severity, is the
// definition of small the hard applicant finding uses (rulings T19-a, T19-c). With none it stays unknown (F1); definitions that disagree
// are unknown. Under only-22 codes a size rule gives no finding of its own, so this finding carries its approval too.
function bySize(onlySmall: boolean, entity: ProfileEntry, ctx: CompareContext): Comparison {
  const head = onlySmall ? "Only small businesses may apply (code 23)" : "Only for-profits other than small businesses may apply (code 22)";
  const rules = ctx.requirements.filter((q) => q.kind === "small_business_size" && q.approved);
  if (rules.length === 0 && ctx.requirements.some((q) => q.kind === "small_business_size")) {
    return unknown(`${head}; the program's size standard awaits approval`, "rule_pending", null, "Approve or reject the size standard rule", entity);
  }
  if (rules.length === 0) return { ...ruleGap(`${head}; the program's size standard is not identified`, "The program's size standard", "Add the program's size standard as a requirement, from the funding announcement"), fact_id: entity.factId };
  const sizes = rules.map((q) => compare(q, ctx));
  const gap = sizes.find((s) => s.outcome === "unknown");
  if (gap) return { ...gap, explanation: `${head}; ${gap.explanation}` };
  if (sizes.some((s) => s.outcome !== sizes[0]!.outcome)) {
    return { ...ruleGap(`${head}; the program's size standards on file disagree: ${sizes.map((s) => s.explanation).join("; ")}`, "One size standard for the program",
      "Keep the size standard the funding announcement states and reject the others"), fact_id: entity.factId };
  }
  return judged((sizes[0]!.outcome === "met") === onlySmall, `${head}; ${sizes.map((s) => s.explanation).join("; ")}`, [entity]);
}

// --- small_business_size (F1): confirmed facts only, affiliates added when they count, nothing assumed ---
const SizeSchema = z.object({
  standard: z.enum(["program", "sba_naics"]), basis: z.enum(["employees", "receipts", "either", "both"]),
  max_employees: z.number().int().positive().optional(), max_receipts_cents: z.number().int().positive().optional(),
  employee_period: z.string().max(200).optional(), receipts_years: z.number().int().min(1).max(10).optional(), include_affiliates: z.boolean().optional(),
}).refine((r) => r.standard === "sba_naics" // F-A7: a program rule says whether affiliates count, with no default; the SBA always counts them
  || (r.include_affiliates !== undefined && (r.basis === "receipts" || r.max_employees !== undefined) && (r.basis === "employees" || r.max_receipts_cents !== undefined))) satisfies z.ZodType<SizeRule>;

// a confirmed fact, or the unknown its absence or its unconfirmed state gives
function strict(ctx: CompareContext, key: FactKey, need: string): ProfileEntry | Comparison {
  const fact = ctx.profile.get(key);
  return !fact ? missingFact(key, need) : fact.confirmed ? fact : toConfirm(fact, need);
}
const isGap = (x: ProfileEntry | Comparison): x is Comparison => "outcome" in x;

function size(rule: SizeRule, ctx: CompareContext): Comparison {
  // F-A7 (I-4): SBA size always counts affiliates (13 CFR 121.103, 121.104, 121.106), so the rule's own flag is never read for it
  const r = rule.standard === "sba_naics" ? { ...rule, include_affiliates: true } : rule;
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
    // The cited SBA standard sets the basis and the limit for this NAICS. Whether a newer standard replaced it cannot be told from the
    // fact (it has no end date): staff re-check it, and the explanation shows its date. The fact states no counting period, so the rule
    // must (NI-3: never assume a period).
    if ((s.basis === "employees" ? r.employee_period : r.receipts_years) === undefined) {
      return ruleGap(`The SBA size standard for NAICS ${s.naics} counts ${s.basis}, but the rule does not state the period it counts them over`,
        `The period the SBA standard counts ${s.basis} over`, "Add the counting period to the size rule, from the SBA standard");
    }
    const out = limit(s.basis, s.limit, `SBA size standard for NAICS ${s.naics}, in effect since ${s.effective_on} (${s.source_url})`, r, ctx, [std, naics]);
    const otherBasis = (r.basis === "employees" || r.basis === "receipts") && r.basis !== s.basis;
    return otherBasis ? { ...out, explanation: `${out.explanation}; the rule names ${r.basis}, but the SBA standard for this NAICS code counts ${s.basis}, so the SBA standard is used` } : out;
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
  const period = employees ? r.employee_period : r.receipts_years !== undefined ? `averaged over ${r.receipts_years} years` : undefined;
  // T19-g: with no period from the funder the count is compared as stated, and the words say so (the SBA path always has one, NI-3)
  const counted = period !== undefined ? ` (${period})` : " (the funder states no counting period)";
  const need = `${standard}: at most ${employees ? `${max} employees` : `${usd(max)} in average annual receipts`}${counted}${r.include_affiliates ? ", affiliates counted" : ""}`;
  const own = strict(ctx, employees ? "employees" : "average_annual_receipts", need);
  if (isGap(own)) return own;
  let total: number;
  let words: string;
  if (employees) {
    const v = own.value as Headcount;
    const off = offPeriod("employees", v, r, need, own);
    if (off) return off;
    total = v.count;
    words = `${v.count} employees (${v.basis})`;
  } else {
    const v = own.value as { cents: number; years: number[] };
    if (r.receipts_years !== undefined && v.years.length !== r.receipts_years) {
      return unknown(`${need}; the figure on file covers ${v.years.length} years`, "missing_facts",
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
      // affiliates' employees carry their period; affiliates' receipts carry none, so a stated period cannot be checked on them
      const off = employees ? offPeriod("affiliate_employees", aff.value as Headcount, r, need, aff)
        : r.receipts_years !== undefined ? unknown(`${need}; the affiliates' receipts on file state no years`, "missing_facts",
          `${label("affiliate_receipts")} averaged over ${r.receipts_years} years`, "Update the affiliates' receipts with the years they average", aff) : null;
      if (off) return off;
      facts.push(aff);
      const add = employees ? (aff.value as Headcount).count : (aff.value as number);
      total += add;
      words += ` plus ${amount(add)} at affiliates (${amount(total)} in all)`;
    } else words += ", with no affiliates";
  }
  return judged(total <= max, `${need}; this customer has ${words}`, facts);
}

// A head count is compared only when it is counted the way the rule states (trimmed, case and spacing aside); never assumed (NI-3).
const sameWords = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");
function offPeriod(key: "employees" | "affiliate_employees", v: Headcount, r: SizeRule, need: string, fact: ProfileEntry): Comparison | null {
  if (r.employee_period === undefined || sameWords(v.basis, r.employee_period)) return null;
  return unknown(`${need}; the count on file is ${v.basis}`, "missing_facts", `${label(key)} counted as ${r.employee_period}`, `Update ${label(key)} counted as ${r.employee_period}`, fact);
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
  const who = `this customer's type is ${ENTITY_WORDS[entity.value as EntityType]}`;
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

// The catalogue's matching_funds is the cash on hand for a match ("The cash it has for a cost share"); in-kind contributions are not
// recorded, so neither $0 nor a cash shortfall proves the match is missing (ruling T19-d).
const IN_KIND = "In-kind contributions toward the match";
const IN_KIND_ACTION = "Record the in-kind contributions the customer can count toward the match";

// A required cost share is two checks (ruling T19-d): this one, hard, that the customer has matching funds; and each stated share, its
// own rule at its own severity. With no approved share rule the share is not identified.
function costShare(r: { share_pct?: number }, ctx: CompareContext): Comparison {
  if (r.share_pct !== undefined) return share(r.share_pct, ctx);
  const need = "Cost sharing is required";
  const fact = plain(ctx, "matching_funds", need);
  const funds = isGap(fact) ? fact
    : (fact.value as number) > 0 ? judged(true, `${need}; this customer has ${usd(fact.value as number)} in cash for a match`, [fact])
      : fact.confirmed ? unknown(`${need}; this customer has no cash for a match, and in-kind contributions are not on file`, "missing_facts", IN_KIND, IN_KIND_ACTION, fact)
        : toConfirm(fact, need);
  const stated = ctx.requirements.some((q) => q.kind === "cost_share" && q.approved && typeof (q.rule as { share_pct?: unknown } | null)?.share_pct === "number");
  return stated ? funds : allOf([funds, ruleGap(`${need}; the share the funder requires is not identified`, "The required matching share", "Add the matching share as a requirement, from the funding announcement")]);
}

function share(pct: number, ctx: CompareContext): Comparison {
  const need = `Needs matching funds of ${pct}% of the amount wanted`;
  const wanted = plain(ctx, "desired_amount", need);
  if (isGap(wanted)) return wanted;
  const matching = plain(ctx, "matching_funds", need);
  if (isGap(matching)) return matching;
  const required = Math.ceil(((wanted.value as number) * pct) / 100);
  const words = `${need} (${usd(required)} on ${usd(wanted.value as number)}); this customer has ${usd(matching.value as number)} in cash`;
  if ((matching.value as number) >= required) return judged(true, words, [matching, wanted]);
  return unknown(`${words}, and in-kind contributions are not on file`, "missing_facts", IN_KIND, IN_KIND_ACTION, matching);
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

// Staff judge it by hand (spec §7.1), as a grant fact linked to this requirement's id (ruling T23-e): confirmed, it is the outcome;
// unconfirmed, it is unknown until an owner or admin confirms it; none, it stays agency work (M-4). A rule rebuilt under a new id has none.
function other(_: unknown, ctx: CompareContext, id: number): Comparison {
  const j = ctx.judgements?.get(id);
  if (!j) {
    return unknown("Staff judge this requirement by hand against the customer's facts", "text_unresolved",
      "A staff judgement of this requirement, citing the fact it rests on", "Judge this requirement and record the judgement as a confirmed fact");
  }
  const said = `A staff judgement says this is ${j.outcome === "met" ? "met" : "not met"}: ${j.note.replace(/[.\s]+$/, "")}`; // its own full stop once
  if (j.stale) { // F-A6 (I-3): confirmed, but the facts it may rest on changed since
    return { ...unknown(`${said} (confirmed, but the customer's facts changed after it was confirmed)`, "facts_to_confirm", null, "Confirm the judgement again"), fact_id: j.factId };
  }
  if (!j.confirmed) {
    return { ...unknown(`${said} (not confirmed yet)`, "facts_to_confirm", null, "An owner or admin confirms or rejects this judgement"), fact_id: j.factId };
  }
  return { outcome: j.outcome, cause: null, confirmed: true, explanation: `${said}. Confirmed by ${j.confirmedBy ?? "an owner or admin"}: ${j.confirmNote ?? ""}`.trimEnd(),
    fact_id: j.factId, missing: null, action: null };
}

const cents = z.number().int().min(0);
const flagName = (key: "certifications" | "registrations") => z.enum(Object.keys(FLAG_PARTS[key]) as [string, ...string[]]);
const kind = <S extends z.ZodType>(schema: S, check: (rule: z.infer<S>, ctx: CompareContext, id: number) => Comparison) => (raw: unknown, ctx: CompareContext, id: number): Comparison => {
  const parsed = schema.safeParse(raw);
  return parsed.success ? check(parsed.data, ctx, id) : ruleGap("This rule could not be read", null, "Correct this rule's parameters");
};

// Each kind's rule as the engine reads it: the staff rule form (Task 22, rule-form.ts) writes exactly these shapes.
export const RULE_SCHEMAS = {
  applicant_type: CodesSchema,
  small_business_size: SizeSchema,
  for_profit: z.object({ for_profit: z.boolean() }),
  location: z.object({ states: z.array(z.enum(STATES)).min(1), basis: z.enum(["state", "service_area"]).default("state") }),
  naics: z.object({ prefixes: z.array(z.string().regex(/^[0-9]{2,6}$/)).min(1) }),
  max_employees: z.object({ max: z.number().int().min(0) }),
  min_years: z.object({ years: z.number().int().min(0).max(200) }),
  min_revenue: z.object({ cents }),
  max_revenue: z.object({ cents }),
  certification: z.object({ name: flagName("certifications") }),
  registration: z.object({ name: flagName("registrations") }),
  cost_share: z.object({ required: z.literal(true).optional(), share_pct: z.number().positive().max(1000).optional() }),
  request_range: z.object({ floor_cents: cents.nullish(), ceiling_cents: cents.nullish() }).refine((r) => r.floor_cents != null || r.ceiling_cents != null),
  other: z.object({}),
} satisfies Record<RequirementKind, z.ZodType>;

const CHECKS: Record<RequirementKind, (rule: unknown, ctx: CompareContext, id: number) => Comparison> = {
  applicant_type: kind(RULE_SCHEMAS.applicant_type, applicantType),
  small_business_size: kind(RULE_SCHEMAS.small_business_size, size),
  for_profit: kind(RULE_SCHEMAS.for_profit, forProfit),
  location: kind(RULE_SCHEMAS.location, location),
  naics: kind(RULE_SCHEMAS.naics, naics),
  max_employees: kind(RULE_SCHEMAS.max_employees, maxEmployees),
  min_years: kind(RULE_SCHEMAS.min_years, minYears),
  min_revenue: kind(RULE_SCHEMAS.min_revenue, revenue(true)),
  max_revenue: kind(RULE_SCHEMAS.max_revenue, revenue(false)),
  certification: kind(RULE_SCHEMAS.certification, flag("certifications")),
  registration: kind(RULE_SCHEMAS.registration, flag("registrations")),
  cost_share: kind(RULE_SCHEMAS.cost_share, costShare),
  request_range: kind(RULE_SCHEMAS.request_range, requestRange),
  other: kind(RULE_SCHEMAS.other, other),
};

// T19-c: a hard applicant rule allowing 22 but not 23 makes every size rule only the definition of small, with no finding of its own
export function sizeIsDefinitionOnly(requirements: readonly Requirement[]): boolean {
  return requirements.some((q) => {
    const parsed = q.kind === "applicant_type" && q.severity === "hard" ? CodesSchema.safeParse(q.rule) : null;
    return parsed?.success === true && parsed.data.codes.includes("22") && !parsed.data.codes.includes("23");
  });
}

export function compare(req: Requirement, ctx: CompareContext): Comparison {
  return Object.hasOwn(CHECKS, req.kind) ? CHECKS[req.kind](req.rule, ctx, req.id) : ruleGap("This kind of rule is not known", null, "Correct this rule's kind");
}
