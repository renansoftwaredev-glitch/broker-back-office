import type { ProposalContent } from "./build";
import { dollarsToCents, hoursCost, roundHours, showValue, type Labelled, type Unit } from "./figure";
import { evaluateFormula, parseFormula, type Formula } from "./formula";

// PG2a: the what-if on the public page. Pure and browser-safe, and it imports nothing that bundles the price catalog. The model is built on
// the server from the snapshot, which never holds a hidden wage (PG3), so neither can the model. The browser recomputes with the same
// evaluator and the same rounding as the send (PG4: once, at the end), and nothing here saves or requests anything. PG15: the "sent"
// figures are the snapshot's own frozen values, never recomputed. Values are in display units: money in dollars, shares as fractions,
// counts and hours as plain numbers. Results and sent figures are in cents and hours.

type Cases<T> = { conservative: T; base: T };
const CASES = ["conservative", "base"] as const;
const both = <T>(f: (c: "conservative" | "base") => T): Cases<T> => ({ conservative: f("conservative"), base: f("base") });
const frozen = (r: Cases<Labelled>): Cases<number> => both((c) => r[c].value);

export type WhatIfInput = { key: string; label: string; unit: Unit; sent: number; min: number; max: number; step: number };
export type WhatIfEstimate = { key: string; need: string; counted: boolean; expression: string; values: Cases<Record<string, number>>; sent: Cases<number> };
// `total` is the sent monthly total. `time.counted` is false when the time estimate's module is planned, so its what-if is marked
// "(not counted)" as the money ones are; `time.sent` holds the sent (capped) hours and their cost, null when the wage is not shown.
export type WhatIfModel = {
  inputs: WhatIfInput[];
  estimates: WhatIfEstimate[];
  total: Cases<number> | null;
  time: { key: string; values: Cases<number>; cap: number | null; wage: Cases<number> | null; counted: boolean; sent: { hours: Cases<number>; cost: Cases<number> | null } } | null;
};
export type WhatIfResult = {
  estimates: { key: string; need: string; counted: boolean; conservative: number; base: number }[];
  total: Cases<number> | null;
  time: { hours: Cases<number>; cost: Cases<number> | null } | null;
};

const plain = (l: Labelled): number => (l.unit === "money" ? l.value / 100 : l.value);

export function whatIfModel(content: ProposalContent): WhatIfModel | null {
  const { money, time } = content;
  const shown = [...money.counted.map((e) => ({ e, counted: true })), ...[...money.planned, ...money.one_time].map((e) => ({ e, counted: false }))];
  const estimates = shown.map(({ e, counted }) => ({
    key: e.key,
    need: e.need,
    counted,
    expression: e.expression,
    values: both((c) => Object.fromEntries(e.factors.map((f) => [f.key, plain(f[c])]))),
    sent: frozen(e),
  }));

  const inputs: WhatIfInput[] = [];
  for (const key of content.what_if_keys) {
    const factor = shown.flatMap(({ e }) => e.factors).find((f) => f.key === key);
    const used = factor ? { label: factor.label, unit: factor.base.unit, sent: plain(factor.base) } : time?.key === key ? { label: time.label, unit: "hours" as const, sent: time.estimate.base.value } : null;
    if (!used) continue;
    const share = used.unit === "share";
    const max = share ? 1 : Math.max(10, Math.ceil(3 * used.sent));
    const step = share ? 0.01 : max >= 100 ? 1 : 0.1;
    // The range is anchored on the sent value (in hundredths), so a sent value between steps ($349.99 on a $1 step) is still one of
    // the slider's own values and the slider starts exactly on it. Values on the grid keep min 0.
    const min = (Math.round(used.sent * 100) % Math.round(step * 100)) / 100;
    inputs.push({ key, ...used, min, max, step });
  }
  if (inputs.length === 0) return null;

  return {
    inputs,
    estimates,
    total: money.total && frozen(money.total),
    time: time && {
      key: time.key,
      values: both((c) => time.estimate[c].value),
      cap: time.cap?.value ?? null,
      wage: time.wage && both((c) => time.wage![c].value / 100),
      counted: !time.planned,
      sent: { hours: frozen(time.hours), cost: time.cost && frozen(time.cost) },
    },
  };
}

// PG4: a formula the snapshot cannot parse, a failed evaluation or a sum past a safe whole number of cents gives null, never a throw.
const parse = (expression: string): Formula | null => {
  try {
    return parseFormula(expression);
  } catch {
    return null;
  }
};
const safe = (cents: number): number | null => (Number.isSafeInteger(cents) ? cents : null);

export function recompute(model: WhatIfModel, changed: Readonly<Record<string, number>>): WhatIfResult {
  // A changed value is clamped to its input's range and replaces that input in both cases, as a typed business figure does.
  const typed: Record<string, number> = {};
  for (const i of model.inputs) {
    const v = Object.hasOwn(changed, i.key) ? changed[i.key] : undefined;
    if (typeof v === "number" && Number.isFinite(v)) typed[i.key] = Math.min(i.max, Math.max(i.min, v));
  }

  const estimates: WhatIfResult["estimates"] = [];
  let countedFailed = false;
  for (const e of model.estimates) {
    const formula = parse(e.expression);
    const cents = CASES.map((c) => {
      const r = formula && evaluateFormula(formula, { ...e.values[c], ...typed });
      return r?.ok ? safe(dollarsToCents(r.value)) : null;
    });
    const [conservative, base] = cents;
    if (conservative == null || base == null) countedFailed ||= e.counted; // left out
    else estimates.push({ key: e.key, need: e.need, counted: e.counted, conservative, base });
  }

  // The total is the sum of the counted estimates; with one of them left out it would understate, so it is left out too.
  const counted = estimates.filter((e) => e.counted);
  const sum = both((c) => safe(counted.reduce((s, e) => s + e[c], 0)));
  const total = counted.length === 0 || countedFailed || sum.conservative === null || sum.base === null ? null : { conservative: sum.conservative, base: sum.base };

  const t = model.time;
  let time: WhatIfResult["time"] = null;
  if (t) {
    const hours = both((c) => roundHours(Math.min(Object.hasOwn(typed, t.key) ? typed[t.key]! : t.values[c], t.cap ?? Infinity)));
    time = { hours, cost: t.wage && both((c) => hoursCost(hours[c], Math.round(t.wage![c] * 100))) };
  }
  return { estimates, total, time };
}

// One line per figure of `current` that differs from the sent (frozen) figure, each labelled "Your what-if" beside what was sent.
// Both cases show as one value when they agree, as the page does. A figure that could not be computed says so (PG4).
export function whatIfLines(model: WhatIfModel, current: WhatIfResult): string[] {
  const range = (r: Cases<number>, unit: "money" | "hours") =>
    r.conservative === r.base ? showValue({ value: r.base, unit }) : `${showValue({ value: r.conservative, unit })} to ${showValue({ value: r.base, unit })}`;
  const line = (name: string, now: Cases<number> | null | undefined, sent: Cases<number>, unit: "money" | "hours") =>
    !now
      ? `${name}: Your what-if could not be computed, sent ${range(sent, unit)}`
      : now.conservative !== sent.conservative || now.base !== sent.base
        ? `${name}: Your what-if ${range(now, unit)}, sent ${range(sent, unit)}`
        : null;
  const counted = (yes: boolean) => (yes ? "" : " (not counted)");
  const t = model.time;
  return [
    ...model.estimates.map((e) => line(`${e.need}${counted(e.counted)}`, current.estimates.find((r) => r.key === e.key), e.sent, "money")),
    model.total && line("Monthly total", current.total, model.total, "money"),
    t && line(`Hours given back${counted(t.counted)}`, current.time?.hours, t.sent.hours, "hours"),
    t?.sent.cost && line(`Time value${counted(t.counted)}`, current.time?.cost, t.sent.cost, "money"),
  ].filter((l): l is string => typeof l === "string");
}
