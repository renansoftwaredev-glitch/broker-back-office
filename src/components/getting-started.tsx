"use client";

import { Check, CircleDot, Clock, ListChecks } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "cn";
import { FormError } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { hideGettingStarted, showGettingStarted } from "@/lib/actions/shell";
import type { Checklist } from "@/lib/home/checklist";

// The Getting started card (Task 96d, direction §3.2): the steps that get a client (or the agency) ready, each with one sentence, a time and
// one button. The current step (the first not done) is drawn in brass. Done steps keep their place, struck through, so the order still
// reads. `hideFor`: the client whose card "Hide for now" hides, for this user only (the agency's card has no hide: it is short and goes
// away by itself).
// `compact` (Agency HQ, Task 98-1c): once a step is done the card is one line ("3 of 4 done. Next: …", the next step's button, "Show all
// steps"); the steps open under it.
export function GettingStarted({ title, checklist, hideFor, compact = false }: { title: string; checklist: Checklist; hideFor?: number; compact?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const { steps, done } = checklist;
  const next = steps.find((step) => step.key === checklist.current);

  if (compact && done > 0 && next) {
    const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
    return (
      <section aria-label={title} className="card flex flex-col">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 md:px-5">
          <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand-strong">
            <ListChecks className="size-4" />
          </span>
          <p className="min-w-56 flex-1 text-sm">
            <span className="font-semibold">{`${title}: ${done} of ${steps.length} done.`}</span>{" "}
            <span className="text-muted-foreground">{`Next: ${lower(next.title)} (${lower(next.time)}).`}</span>
          </p>
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={done}
            aria-valuetext={`${done} of ${steps.length} done`}
            className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-secondary max-lg:hidden"
          >
            <div className="h-full rounded-full bg-brand" style={{ width: `${(done / steps.length) * 100}%` }} />
          </div>
          <div className="flex flex-wrap items-center gap-2 max-sm:basis-full max-sm:pl-[3.125rem]">
            <Link href={next.action.href} className={buttonVariants({ variant: "outline", size: "sm" })}>{next.action.label}</Link>
            <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls="getting-started-steps" onClick={() => setOpen(!open)}>
              {open ? "Hide the steps" : "Show all steps"}
            </Button>
          </div>
        </div>
        {open && (
          <ol id="getting-started-steps" className="flex flex-col border-t px-4 md:px-5">
            {steps.map((step) => (
              <li key={step.key} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 border-t py-3 first:border-t-0">
                <span aria-hidden="true" className={cn("mt-px flex size-6 items-center justify-center rounded-full border-[1.5px] border-input", step.done && "border-success bg-success text-primary-foreground")}>
                  {step.done && <Check className="size-3.5" strokeWidth={3} />}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className={cn("font-semibold", step.done && "font-medium text-muted-foreground")}>
                    <span className="sr-only">{step.done ? "Done: " : "To do: "}</span>
                    {step.title}
                  </span>
                  <span className="max-w-[56ch] text-sm text-muted-foreground">{step.sentence}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    );
  }

  async function hide() {
    if (hideFor === undefined) return;
    setBusy(true);
    setProblem(null);
    const result = await hideGettingStarted(hideFor).catch(() => ({ ok: false as const, error: "Could not hide the list. Try again." }));
    setBusy(false);
    if (!result.ok) return setProblem(result.error);
    // the card leaves the page: the focus goes to the page's heading instead of being lost
    document.getElementById("main")?.focus();
    router.refresh();
  }

  return (
    <section aria-labelledby="getting-started-title" className="card flex flex-col gap-4 p-5 md:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="getting-started-title" className="section-title text-balance">{title}</h2>
          <p className="meta">
            {done} of {steps.length} done. The list goes away when all are done.
          </p>
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={done}
            aria-valuetext={`${done} of ${steps.length} done`}
            className="mt-2 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-secondary"
          >
            <div className="h-full rounded-full bg-brand transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(done / steps.length) * 100}%` }} />
          </div>
        </div>
        {hideFor !== undefined && (
          <Button type="button" variant="ghost" size="sm" disabled={busy} aria-describedby={problem ? "getting-started-error" : undefined} onClick={hide} className="shrink-0">
            Hide for now
          </Button>
        )}
      </div>
      <FormError id="getting-started-error" message={problem} />
      <ol className="flex flex-col">
        {steps.map((step) => {
          const now = step.key === checklist.current;
          return (
            <li
              key={step.key}
              aria-current={now ? "step" : undefined}
              className={cn(
                "grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 border-t py-3.5 sm:grid-cols-[1.75rem_minmax(0,1fr)_auto]",
                now && "-mx-3 rounded-lg border-t-transparent bg-brand-soft px-3 py-4 [&+li]:border-t-transparent",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "mt-px flex size-6 items-center justify-center rounded-full border-[1.5px] border-input",
                  step.done && "border-success bg-success text-primary-foreground",
                  now && "border-brand text-brand-strong",
                )}
              >
                {step.done ? <Check className="size-3.5" strokeWidth={3} /> : now ? <CircleDot className="size-3.5" /> : null}
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className={cn("font-semibold", step.done && "font-medium text-muted-foreground line-through decoration-input")}>
                  <span className="sr-only">{step.done ? "Done: " : now ? "Next: " : "To do: "}</span>
                  {step.title}
                </span>
                <span className="max-w-[56ch] text-sm text-muted-foreground">{step.sentence}</span>
                {!step.done && (
                  <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock aria-hidden="true" className="size-3.5 shrink-0" />
                    {step.time}
                  </span>
                )}
              </div>
              {!step.done && (
                <Link
                  href={step.action.href}
                  className={cn(buttonVariants({ variant: now ? "default" : "outline", size: "sm" }), "col-start-2 justify-self-start sm:col-start-3 sm:justify-self-end")}
                >
                  {step.action.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** On Home while the card is hidden (review M8): brings it back. The button goes with it, so the focus moves to the page first. */
export function ShowGettingStarted({ clientId }: { clientId: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function show() {
    setBusy(true);
    setProblem(null);
    const result = await showGettingStarted(clientId).catch(() => ({ ok: false as const, error: "Could not show the checklist. Try again." }));
    setBusy(false);
    if (!result.ok) return setProblem(result.error);
    document.getElementById("main")?.focus();
    router.refresh();
  }
  return (
    <>
      <Button type="button" variant="ghost" disabled={busy} aria-describedby={problem ? "show-checklist-error" : undefined} onClick={show}>
        Show the checklist
      </Button>
      <FormError id="show-checklist-error" message={problem} />
    </>
  );
}
