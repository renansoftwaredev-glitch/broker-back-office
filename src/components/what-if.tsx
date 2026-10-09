"use client";

import { useRef, useState } from "react";
import { showValue } from "@/lib/proposals/figure";
import { recompute, whatIfLines, type WhatIfInput, type WhatIfModel } from "@/lib/proposals/what-if";

// PG2a: the prospect's what-if, at the end of the money section on the public page only, hidden in print. Its state lives here alone:
// no server action, request, storage, cookie or route param, so a reload or a print shows only the sent figures. PG15: each line's
// "sent" figure is the snapshot's frozen value, and no line shows while nothing has moved.

const SMALL = "text-[0.8125rem] text-muted-foreground";
// The results follow the sliders once they rest, so the polite live region speaks once per change, not once per step.
const SETTLE_MS = 500;

const readout = (i: WhatIfInput, v: number): string => showValue({ value: i.unit === "money" ? Math.round(v * 100) : v, unit: i.unit });
// The value in words for a screen reader: "40 hours", not "40 h".
const spoken = (i: WhatIfInput, v: number): string => (i.unit === "hours" ? `${showValue({ value: v, unit: "count" })} ${v === 1 ? "hour" : "hours"}` : readout(i, v));

export function WhatIf({ model }: { model: WhatIfModel }) {
  const [changed, setChanged] = useState<Record<string, number>>({});
  const [settled, setSettled] = useState<Record<string, number>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lines = Object.keys(settled).length === 0 ? [] : whatIfLines(model, recompute(model, settled));

  const update = (next: Record<string, number>, wait: number) => {
    setChanged(next);
    clearTimeout(timer.current);
    if (wait === 0) setSettled(next);
    else timer.current = setTimeout(() => setSettled(next), wait);
  };

  return (
    <section aria-labelledby="what-if-title" className="mt-8 rounded-lg border border-border bg-card p-4 print:hidden">
      <h3 id="what-if-title" className="font-heading text-base font-semibold">
        Try your own numbers
      </h3>
      <p className="mt-1">Move a slider to see what changes with your own numbers. Nothing you try here is saved, and the figures on this page stay as sent.</p>
      <p className={`mt-1 ${SMALL}`}>
        Each line shows your what-if beside the figure we sent, worked out with the same formulas. Either one reads Assumption while it still uses a
        number we chose.
      </p>
      <div className="mt-4 grid gap-4">
        {model.inputs.map((i) => {
          const moved = Object.hasOwn(changed, i.key);
          const v = moved ? changed[i.key]! : i.sent;
          const id = `what-if-${i.key}`;
          return (
            <div key={i.key}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <label htmlFor={id} className="font-medium">
                  {i.label}
                </label>
                <span>
                  <span className="font-medium tabular-nums">{readout(i, v)}</span> <span className={SMALL}>{moved ? "Your figure" : "Base case, as sent"}</span>
                </span>
              </div>
              <input
                id={id}
                type="range"
                min={i.min}
                max={i.max}
                step={i.step}
                value={v}
                aria-valuetext={spoken(i, v)}
                onChange={(e) => update({ ...changed, [i.key]: Number(e.target.value) }, SETTLE_MS)}
                className="mt-1 h-6 w-full accent-primary"
              />
            </div>
          );
        })}
      </div>
      <ul aria-live="polite" className="mt-4 grid gap-1">
        {lines.length === 0 ? <li>No what-if yet.</li> : lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      <button
        type="button"
        onClick={() => update({}, 0)}
        className="mt-4 inline-flex min-h-9 items-center justify-center rounded-md border border-border bg-card px-4 text-sm font-medium shadow-xs hover:bg-accent"
      >
        Back to the sent figures
      </button>
    </section>
  );
}
