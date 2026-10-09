import { estimateRestsOnAssumption, type RoiBlock, type RoiEstimate, type RoiInput } from "@/lib/packs/schema";
import { BASIS_WORDS, prefillCents, priceLabel, type CatalogRow } from "./catalog";
import { parseFigure, type DraftTool, type OwnFigure } from "./draft";
import { evaluateFormula, parseFormula, renderFormula, type Evaluation } from "./formula";
import { isLive, type ModuleKey, type ModuleRegistry } from "./modules";
import type { OfferPlan } from "./offer";

// Every number a proposal shows, as a labelled value (spec §5). Pure: the editor preview and the server build both use it.
// Money is integer cents. The formula evaluator returns doubles; each estimate is rounded once, at the end, to whole dollars.

export type Unit = RoiInput["unit"];
export type Kind = "business" | "sourced" | "assumption" | "computed";
// `source` is the 1-based number in the Sources list; `formula` is required for "computed".
export type Labelled = { value: number; unit: Unit; kind: Kind; source?: number; formula?: string };
export type Range = { conservative: Labelled; base: Labelled };

export type SourceRef = { name: string; url: string | null; date: string | null; kind: string | null };
export type Cite = (ref: SourceRef) => number;

// One Sources list per proposal: a source cited twice (same name and link) keeps its first number.
export function citations(): { cite: Cite; list: SourceRef[] } {
  const list: SourceRef[] = [];
  const cite: Cite = (ref) => {
    const at = list.findIndex((s) => s.name === ref.name && s.url === ref.url);
    if (at >= 0) return at + 1;
    list.push(ref);
    return list.length;
  };
  return { cite, list };
}

export const labelWord = (l: Labelled): string =>
  l.kind === "business" ? "Your figure" : l.kind === "sourced" ? `Source ${l.source}` : l.kind === "assumption" ? "Assumption" : "Computed";

const wholeUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const centsUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const upTo2 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const upTo1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

// "$1,496" when whole, "$4,969.80" otherwise, "-$397" below zero.
export const usd = (cents: number): string => (cents % 100 === 0 ? wholeUsd : centsUsd).format(cents / 100);
export const pct = (share: number): string => `${+(share * 100).toFixed(2)}%`;
export const showValue = (l: Pick<Labelled, "value" | "unit">): string =>
  l.unit === "money" ? usd(l.value) : l.unit === "share" ? pct(l.value) : l.unit === "hours" ? `${upTo1.format(l.value)} h` : upTo2.format(l.value);
// Headline ranges round down to the nearest $100 (spec §5).
export const floorTo100 = (cents: number): number => Math.floor(cents / 10_000) * 10_000;

// The rounding rules (plan: Rounding), shared with the what-if (Task 13) so the same figures always give the same cents.
// Money rounds once to whole dollars, hours to one decimal; `+ 0` turns -0 into 0.
export const dollarsToCents = (dollars: number): number => Math.round(dollars) * 100 + 0;
export const roundHours = (hours: number): number => Math.round(hours * 10) / 10 + 0;
// Hours × an hourly wage in cents, in integers (tenths of an hour × cents), rounded once to whole dollars.
export const hoursCost = (hours: number, wageCents: number): number => Math.round((Math.round(hours * 10) * wageCents) / 1000) * 100 + 0;

const computed = (value: number, unit: Unit, formula: string): Labelled => ({ value, unit, kind: "computed", formula });

// `basis` is the effective basis: "business" once the prospect gave the figure (PG8), so estimateRestsOnAssumption reads these.
export type ResolvedInput = { key: string; label: string; unit: Unit; basis: RoiInput["basis"]; conservative: Labelled | null; base: Labelled | null; benchmark: string | null };

// The pack's inputs with the business's figures laid over them. A blank or unparsable figure keeps the pack value; an unparsable one
// is also an error. Pack money is dollars, stored here as cents.
export function resolveInputs(roi: RoiBlock, figures: Record<string, OwnFigure>, cite: Cite): { inputs: Map<string, ResolvedInput>; errors: Record<string, string> } {
  const inputs = new Map<string, ResolvedInput>();
  const errors: Record<string, string> = {};
  for (const input of roi.inputs) {
    const { key, label, unit } = input;
    const typed = Object.hasOwn(figures, key) ? parseFigure(unit, figures[key]!.value) : null;
    if (typed && !typed.ok) errors[key] = typed.error;
    if (typed?.ok && typed.value !== null) {
      const own: Labelled = { value: typed.value, unit, kind: "business" };
      inputs.set(key, { key, label, unit, basis: "business", conservative: own, base: { ...own }, benchmark: null });
      continue;
    }
    if (input.basis === "business" || input.conservative === null || input.base === null) {
      inputs.set(key, { key, label, unit, basis: input.basis, conservative: null, base: null, benchmark: "Set per client" });
      continue;
    }
    // PG5: only a sourced input (research basis V, held by the pack schema) is cited; an assumption is labelled as one.
    const source = input.basis === "sourced" ? cite({ name: input.source, url: input.url ?? null, date: null, kind: null }) : undefined;
    const kind: Kind = input.basis === "sourced" ? "sourced" : "assumption";
    const at = (v: number): Labelled => ({ value: unit === "money" ? Math.round(v * 100) : v, unit, kind, ...(source === undefined ? {} : { source }) });
    const [conservative, base] = [at(input.conservative), at(input.base)];
    const range = conservative.value === base.value ? showValue(conservative) : `${showValue(conservative)} to ${showValue(base)}`;
    inputs.set(key, { key, label, unit, basis: input.basis, conservative, base, benchmark: `${range}, ${input.basis === "sourced" ? input.source : "Assumption"}` });
  }
  return { inputs, errors };
}

export type Estimate = {
  key: string;
  need: string;
  module: ModuleKey;
  period: "month" | "one_time";
  section: "money" | "time";
  // The pack formula as written, re-evaluated by the what-if (Task 13).
  expression: string;
  conservative: Labelled;
  base: Labelled;
  units: { label: string; conservative: Labelled; base: Labelled } | null;
  factors: { key: string; label: string; conservative: Labelled; base: Labelled }[];
  // PG5b: true when an input it uses is still an assumption, so it is hidden unless shown, and labelled "Assumption" when shown.
  assumption: boolean;
};
export type Failure = { ok: false; reason: Exclude<Evaluation, { ok: true }>["reason"]; why: string };

export function computeEstimate(est: RoiEstimate, roi: RoiBlock, inputs: Map<string, ResolvedInput>): { ok: true; estimate: Estimate } | Failure {
  const formula = parseFormula(est.formula);
  const fail = (reason: Failure["reason"], key = ""): Failure => ({
    ok: false,
    reason,
    why:
      reason === "missing"
        ? `"${est.need}" is left out: enter ${inputs.get(key)?.label ?? key}.`
        : reason === "zero_division"
          ? `"${est.need}" is left out: one of its figures is zero.`
          : `"${est.need}" is left out: we could not compute it, because its figures are too large.`,
  });

  const cases = {} as Record<"conservative" | "base", Labelled>;
  for (const c of ["conservative", "base"] as const) {
    const at = (key: string) => inputs.get(key)?.[c] ?? null;
    const values: Record<string, number> = {};
    for (const key of formula.names) {
      const l = at(key);
      if (l) values[key] = l.unit === "money" ? l.value / 100 : l.value;
    }
    const result = evaluateFormula(formula, values);
    if (!result.ok) return fail(result.reason, result.reason === "missing" ? result.key : "");
    const value = est.section === "money" ? dollarsToCents(result.value) : roundHours(result.value);
    if (!Number.isSafeInteger(est.section === "money" ? value : Math.round(value * 10))) return fail("overflow");
    cases[c] = computed(value, est.section === "money" ? "money" : "hours", renderFormula(formula, (key) => showValue(at(key)!)));
  }

  let units: Estimate["units"] = null;
  const unit = inputs.get(roi.unit.input);
  if (est.section === "money" && formula.names.includes(roi.unit.input) && unit?.conservative && unit.base && unit.conservative.value > 0 && unit.base.value > 0) {
    const per = (c: "conservative" | "base") => computed(Math.round((cases[c].value / unit[c]!.value) * 10) / 10, "count", `${usd(cases[c].value)} ÷ ${usd(unit[c]!.value)}`);
    units = { label: roi.unit.label, conservative: per("conservative"), base: per("base") };
  }

  return {
    ok: true,
    estimate: {
      key: est.key,
      need: est.need,
      module: est.module,
      period: est.period,
      section: est.section,
      expression: est.formula,
      conservative: cases.conservative,
      base: cases.base,
      units,
      factors: formula.names.map((key) => {
        const input = inputs.get(key)!;
        return { key, label: input.label, conservative: input.conservative!, base: input.base! };
      }),
      assumption: estimateRestsOnAssumption(est, [...inputs.values()]),
    },
  };
}

// PG5b: an estimate on an assumption appears only when the owner switched it on (draft.show_estimates).
export const estimateShown = (e: Pick<Estimate, "key" | "assumption">, show: Record<string, boolean>): boolean => !e.assumption || show[e.key] === true;

// PG5a: the evidence behind an estimate's "why" is cited only when it was read on the source's own page (why_basis "V").
export const whySource = (est: RoiEstimate, cite: Cite): number | null =>
  est.why_basis === "V" ? cite({ name: est.why_source, url: est.why_url ?? null, date: null, kind: null }) : null;

export function sumRange(items: Range[], formula: string): Range | null {
  if (items.length === 0) return null;
  const unit = items[0]!.conservative.unit;
  const sum = (c: "conservative" | "base") => items.reduce((total, r) => total + r[c].value, 0);
  return { conservative: computed(sum("conservative"), unit, formula), base: computed(sum("base"), unit, formula) };
}

// PG3: dollars appear only when the wage is shown (cost ÷ hours would reveal it), and only when there is a wage (F12). PG5b: when the
// hours or the wage are still our assumption, dollars appear only once the estimate is switched on (`shown`), labelled as an assumption.
export function timeGivenBack(
  est: Estimate,
  wage: ResolvedInput,
  staffHours: number | null,
  showWage: boolean,
  shown: boolean,
): { hours: Range; cost: Range | null; wage: Range | null; capped: boolean; assumption: boolean } {
  const cap = (l: Labelled): Labelled =>
    staffHours === null ? l : computed(roundHours(Math.min(l.value, staffHours)), "hours", `the lower of ${showValue(l)} and the ${showValue({ value: roundHours(staffHours), unit: "hours" })} your team gave`);
  const hours = { conservative: cap(est.conservative), base: cap(est.base) };
  const capped = staffHours !== null && (est.conservative.value > staffHours || est.base.value > staffHours);
  const hasWage = wage.conservative !== null && wage.base !== null;
  const assumption = est.assumption || wage.basis === "assumption";
  if (!showWage || !hasWage || (assumption && !shown)) return { hours, cost: null, wage: null, capped, assumption: est.assumption };
  const cost = (c: "conservative" | "base"): Labelled => computed(hoursCost(hours[c].value, wage[c]!.value), "money", `${showValue(hours[c])} × ${usd(wage[c]!.value)}`);
  return { hours, cost: { conservative: cost("conservative"), base: cost("base") }, wage: { conservative: wage.conservative!, base: wage.base! }, capped, assumption };
}

export type SoftwareStatus = "replaced" | "planned" | "connect" | "stays";
// `price_label` is the catalog's caption for a catalog price ("List price (billed annually)"), null for the business's figure.
export type SoftwareRow = { tool: string; plan: string; cost: Labelled; price_label: string | null; status: SoftwareStatus; status_text: string; saving_month: Labelled | null; saving_year: Labelled | null };

const sumFormula = (rows: SoftwareRow[]): string => rows.map((r) => usd(r.cost.value)).join(" + ") || "none listed";

export function softwareSection(
  tools: DraftTool[],
  catalog: readonly CatalogRow[],
  modules: ModuleRegistry,
  cite: Cite,
): { rows: SoftwareRow[]; today: Labelled; stop: Labelled; stays: Labelled; errors: string[] } {
  const rows: SoftwareRow[] = [];
  const errors: string[] = [];
  for (const t of tools) {
    const row = t.catalog_id === null ? null : catalog.find((r) => r.id === t.catalog_id);
    if (row === undefined) {
      errors.push(`The price catalog has no tool "${t.catalog_id}". Type it in instead.`);
      continue;
    }
    const name = row ? row.tool : t.name;
    const plan = row ? row.plan : t.plan;
    const named = plan ? `${name} (${plan})` : name;
    // A catalog row's quantity counts users or seats, so it must be 1 unless the row is priced per user (Task 2). A typed figure is per
    // unit and the quantity multiplies it (F13).
    if (row && !row.per_user && t.quantity > 1) {
      errors.push(`${named}: this tool is priced per account, not per user. Set the quantity to 1.`);
      continue;
    }
    const qty = t.quantity;

    let price: number;
    let cost: Labelled;
    if (t.monthly !== null) {
      const typed = parseFigure("money", t.monthly);
      if (!typed.ok || typed.value === null) {
        errors.push(`Enter what they pay for ${named} as an amount like 350 or 349.99.`);
        continue;
      }
      price = typed.value;
      cost = { value: price * qty, unit: "money", kind: "business" };
    } else {
      const catalogPrice = row ? prefillCents(row) : null;
      if (row === null || catalogPrice === null) {
        // PG5a: a price not read on the vendor's own page, or none at all, needs the business's own figure.
        const why = !row
          ? ""
          : row.basis === "T" || row.basis === "NP"
            ? ": the catalog has no published price"
            : row.price_cents === null
              ? ": the catalog has no monthly price"
              : ": the catalog price was not read on the vendor's pricing page";
        errors.push(`Enter what they pay for ${named}${why}.`);
        continue;
      }
      price = catalogPrice;
      const source = cite({ name: `${row.tool} pricing page`, url: row.url, date: row.checked, kind: BASIS_WORDS[row.basis] });
      cost = qty === 1 ? { value: price, unit: "money", kind: "sourced", source } : { value: price * qty, unit: "money", kind: "computed", formula: `${qty} × ${usd(price)}`, source };
    }

    // A catalog row needs its modules only when it replaces; a typed tool needs the modules the person chose.
    const needs = row ? (row.fit === "replace" ? row.modules : []) : t.modules;
    let status: SoftwareStatus;
    let status_text: string;
    if (row && (row.fit === "connect" || row.fit === "connect_partial")) {
      status = "connect";
      // F19: "we connect to it" only once the integrations module is live.
      status_text = isLive(modules, ["integrations"]) ? "Stays, we connect to it" : `Stays (connection planned with ${modules.integrations.roadmap})`;
    } else if (needs.length === 0) {
      [status, status_text] = ["stays", "Stays"];
    } else if (isLive(modules, needs)) {
      [status, status_text] = ["replaced", "Replaced"];
    } else {
      status = "planned";
      status_text = `Planned: coming with ${modules[needs.find((k) => modules[k].status !== "live")!].roadmap}`;
    }

    const replaced = status === "replaced";
    rows.push({
      tool: name,
      plan: qty > 1 ? [plan, `${qty} × ${usd(price)}`].filter(Boolean).join(", ") : plan,
      cost,
      price_label: t.monthly === null && row ? priceLabel(row) : null,
      status,
      status_text,
      saving_month: replaced ? cost : null,
      saving_year: replaced ? computed(cost.value * 12, "money", `${usd(cost.value)} × 12`) : null,
    });
  }
  const stopped = rows.filter((r) => r.status === "replaced");
  const today = computed(rows.reduce((sum, r) => sum + r.cost.value, 0), "money", sumFormula(rows));
  const stop = computed(stopped.reduce((sum, r) => sum + r.cost.value, 0), "money", sumFormula(stopped));
  const stays = computed(today.value - stop.value, "money", `${usd(today.value)} − ${usd(stop.value)}`);
  return { rows, today, stop, stays, errors };
}

export type OptionPrices = {
  monthly_per_location: number;
  setup_per_location: number;
  monthly_all: number;
  setup_all: number;
  twelve_months_per_location: number;
  annual_per_location: number;
  annual_all: number;
};

// An unset fee counts as 0 here (the preview only; Task 6 blocks the send). "Per location for 12 months" has no discount (PG1);
// the annual prepay price rounds once per location, then multiplies by the locations.
export function optionPrices(plan: OfferPlan, locations: number, discountBp: number): OptionPrices {
  const monthly = plan.monthly_cents ?? 0;
  const setup = plan.setup_cents ?? 0;
  const annual = Math.round((monthly * 12 * (10_000 - discountBp)) / 10_000);
  return {
    monthly_per_location: monthly,
    setup_per_location: setup,
    monthly_all: monthly * locations,
    setup_all: setup * locations,
    twelve_months_per_location: monthly * 12,
    annual_per_location: annual,
    annual_all: annual * locations,
  };
}

export type OptionLine = { title: string; what: string; why: string; monthly_cents: number };
export type OptionGroup = { title: string; subtotal_cents: number; lines: OptionLine[] };

// PG1, Decision 3: only lines on live modules (managed stack included) are shown and priced. Task 6 compares `shown_cents` with the fee.
export function planGroups(plan: OfferPlan, modules: ModuleRegistry): { groups: OptionGroup[]; hidden: { group: string; title: string; module: ModuleKey }[]; shown_cents: number } {
  const groups: OptionGroup[] = [];
  const hidden: { group: string; title: string; module: ModuleKey }[] = [];
  for (const group of plan.groups) {
    const lines: OptionLine[] = [];
    for (const line of group.lines) {
      if (isLive(modules, [line.module])) lines.push({ title: line.title, what: line.what, why: line.why, monthly_cents: line.monthly_cents });
      else hidden.push({ group: group.title, title: line.title, module: line.module });
    }
    if (lines.length > 0) groups.push({ title: group.title, subtotal_cents: lines.reduce((sum, l) => sum + l.monthly_cents, 0), lines });
  }
  return { groups, hidden, shown_cents: groups.reduce((sum, g) => sum + g.subtotal_cents, 0) };
}

// What the tools that stay cost, plus the option's monthly fee for every location, against what they pay today (cents).
export function afterTrifecta(stays: Labelled, monthlyAll: number, option: "Option A" | "Option B", today: number): { option: "Option A" | "Option B"; after: Labelled; sentence: string } {
  const after = computed(stays.value + monthlyAll, "money", `${usd(stays.value)} + ${usd(monthlyAll)}`);
  const d = today - after.value;
  const sentence = d > 0 ? `Saves ${usd(d)} a month` : d < 0 ? `Costs ${usd(-d)} a month more than your tools today` : "Costs the same as your tools today";
  return { option, after, sentence };
}
