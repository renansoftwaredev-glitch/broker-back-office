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
// `counted` is false for a planned or a one-time estimate (`one_time` tells them apart): the monthly total leaves both out. `assumption` is the
// snapshot's own flag, so the sent figure reads "Assumption"; `assumed` lists the inputs that are our assumptions, so a what-if still rests on
// one while any of them is not the prospect's own.
export type WhatIfEstimate = {
  key: string;
  need: string;
  counted: boolean;
  one_time: boolean;
  expression: string;
  values: Cases<Record<string, number>>;
  sent: Cases<number>;
  assumption: boolean;
  assumed: string[];
};
// `total` is the sent monthly total. `time.counted` is false when the time estimate's module is planned, so its what-if is marked
// "(not counted)" as the money ones are; `time.sent` holds the sent (capped) hours and their cost, null when the wage is not shown.
// `time.assumption`: whether the hours, and the wage, as sent rest on our assumption.
export type WhatIfModel = {
  inputs: WhatIfInput[];
  estimates: WhatIfEstimate[];
  total: Cases<number> | null;
  time: {
    key: string;
    values: Cases<number>;
    cap: number | null;
    wage: Cases<number> | null;
    counted: boolean;
    sent: { hours: Cases<number>; cost: Cases<number> | null };
    assumption: { hours: boolean; wage: boolean };
  } | null;
};
// `own`: the inputs the prospect set to a value of their own, other than the one sent.
export type WhatIfResult = {
  estimates: { key: string; need: string; counted: boolean; conservative: number; base: number }[];
  total: Cases<number> | null;
  time: { hours: Cases<number>; cost: Cases<number> | null } | null;
  own: string[];
};

const plain = (l: Labelled): number => (l.unit === "money" ? l.value / 100 : l.value);

export function whatIfModel(content: ProposalContent): WhatIfModel | null {
  const { money, time } = content;
  const shown = [
    ...money.counted.map((e) => ({ e, counted: true, one_time: false })),
    ...money.planned.map((e) => ({ e, counted: false, one_time: false })),
    ...money.one_time.map((e) => ({ e, counted: false, one_time: true })),
  ];
  const estimates = shown.map(({ e, counted, one_time }) => ({
    key: e.key,
    need: e.need,
    counted,
    one_time,
    expression: e.expression,
    values: both((c) => Object.fromEntries(e.factors.map((f) => [f.key, plain(f[c])]))),
    sent: frozen(e),
    assumption: e.assumption,
    assumed: e.factors.filter((f) => f.conservative.kind === "assumption" || f.base.kind === "assumption").map((f) => f.key),
  }));

  const inputs: WhatIfInput[] = [];
  for (const key of content.what_if_keys) {
    const factor = shown.flatMap(({ e }) => e.factors).find((f) => f.key === key);
    const used = factor ? { label: factor.label, unit: factor.base.unit, sent: plain(factor.base) } : time?.key === key ? { label: time.label, unit: "hours" as const, sent: time.estimate.base.value } : null;
    if (!used) continue;
    const share = used.unit === "share";
    const max = share ? 1 : Math.max(10, Math.ceil(3 * used.sent));
    const step = share ? 0.01 : max >= 100 ? 1 : 0.1;
    // The range is anchored on the sent value, so a sent value between steps ($349.99 on a $1 step, 33.3% on a 1% step) is still one of
    // the slider's own values and the slider starts exactly on it. Values on the grid keep min 0. The sum works in whole units of the
    // value's own scale (hundredths of a dollar, a count or an hour; hundredths of a percent for a share), so it stays exact.
    const scale = share ? 10_000 : 100;
    const min = (Math.round(used.sent * scale) % Math.round(step * scale)) / scale;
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
      assumption: { hours: time.hours.base.kind === "assumption", wage: time.wage?.base.kind === "assumption" },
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
  const own: string[] = [];
  for (const i of model.inputs) {
    const v = Object.hasOwn(changed, i.key) ? changed[i.key] : undefined;
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    typed[i.key] = Math.min(i.max, Math.max(i.min, v));
    if (typed[i.key] !== i.sent) own.push(i.key);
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
  return { estimates, total, time, own };
}

// One line per figure of `current` that differs from the sent (frozen) figure, each labelled "Your what-if" beside what was sent. Either
// one reads "Assumption" when it rests on one of our assumptions: the sent figure as the snapshot says, the what-if while an assumed input
// it uses is not the prospect's own. Both cases show as one value when they agree, as the page does. A figure that could not be computed
// says so (PG4).
export function whatIfLines(model: WhatIfModel, current: WhatIfResult): string[] {
  type Side = { at: Cases<number>; assumed: boolean };
  const range = (r: Cases<number>, unit: "money" | "hours") =>
    r.conservative === r.base ? showValue({ value: r.base, unit }) : `${showValue({ value: r.conservative, unit })} to ${showValue({ value: r.base, unit })}`;
  const label = (assumed: boolean) => (assumed ? " (Assumption)" : "");
  const line = (name: string, now: Side | null, sent: Side, unit: "money" | "hours") =>
    !now
      ? `${name}: Your what-if could not be computed, sent ${range(sent.at, unit)}${label(sent.assumed)}`
      : now.at.conservative !== sent.at.conservative || now.at.base !== sent.at.base
        ? `${name}: Your what-if ${range(now.at, unit)}${label(now.assumed)}, sent ${range(sent.at, unit)}${label(sent.assumed)}`
        : null;
  const side = (at: Cases<number> | null | undefined, assumed: boolean): Side | null => (at ? { at, assumed } : null);
  const own = new Set(current.own);
  const rests = (keys: readonly string[]) => keys.some((key) => !own.has(key));
  const note = (e: { counted: boolean; one_time?: boolean }) => (e.counted ? "" : e.one_time ? " (one-time)" : " (not counted)");
  const counted = model.estimates.filter((e) => e.counted);
  const t = model.time;
  const hoursAssumed = t !== null && t.assumption.hours && !own.has(t.key);
  return [
    ...model.estimates.map((e) => {
      const now = current.estimates.find((r) => r.key === e.key);
      return line(`${e.need}${note(e)}`, side(now, rests(e.assumed)), { at: e.sent, assumed: e.assumption }, "money");
    }),
    model.total &&
      line("Monthly total", side(current.total, counted.some((e) => rests(e.assumed))), { at: model.total, assumed: counted.some((e) => e.assumption) }, "money"),
    t && line(`Hours given back${note(t)}`, side(current.time?.hours, hoursAssumed), { at: t.sent.hours, assumed: t.assumption.hours }, "hours"),
    t?.sent.cost &&
      line(`Time value${note(t)}`, side(current.time?.cost, hoursAssumed || t.assumption.wage), { at: t.sent.cost, assumed: t.assumption.hours || t.assumption.wage }, "money"),
  ].filter((l): l is string => typeof l === "string");
}
