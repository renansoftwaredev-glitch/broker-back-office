"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cn } from "cn";
import { Node, STATE_WORDS } from "@/components/funding/deal/node";
import type { Phase as PhaseKey, StopState } from "@/lib/funding/phases";

// A phase of the deal page as a numbered stop down the line (spec §17.1 item 4, §17.7). Open, it shows its title, its status line, its
// figure and its content; folded, one line with its summary (or when it opens) and Open, a button with aria-expanded that controls the
// content. The content is always on the page (hidden while folded), so a form keeps what was typed. A link to "#phase-<key>" opens the
// phase and brings it into view, focus on its heading (the headline card's actions).
export function PhaseItem({
  n,
  phase,
  area,
  title,
  state,
  open: openAtFirst,
  line,
  status,
  figure,
  children,
}: {
  n: number;
  phase: PhaseKey;
  area: string; // Apply, Documents, Review …
  title: string; // the open phase's heading ("Who got the file"); the area for Apply, Documents and Funded
  state: StopState;
  open: boolean;
  line: string; // the folded line: the summary, or when it opens
  status?: ReactNode; // the open phase's status line, after its area
  figure?: ReactNode; // the large number at the right, with its words
  children: ReactNode;
}) {
  // The rule's answer may change while the page is open (a refresh after a move or a save): a phase it opens, opens; one it would fold stays
  // as the person left it, so nothing folds under their hands. The current phase is always open.
  const [opened, setOpened] = useState(openAtFirst);
  const [ruled, setRuled] = useState(openAtFirst);
  if (ruled !== openAtFirst) {
    setRuled(openAtFirst);
    if (openAtFirst) setOpened(true);
  }
  const open = opened || state === "current";
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const toggles = state !== "current";

  useEffect(() => {
    const fromHash = () => {
      if (window.location.hash !== `#phase-${phase}`) return;
      setOpened(true);
      requestAnimationFrame(() => {
        heading.current?.scrollIntoView({ block: "start" });
        heading.current?.focus({ preventScroll: true });
      });
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [phase]);

  const name = `Phase ${n} of 6, ${area}${STATE_WORDS[state] === "current" ? ", current" : ""}`;
  return (
    <li id={`phase-${phase}`} className="grid scroll-mt-24 grid-cols-[2.75rem_minmax(0,1fr)] items-start gap-x-8 max-md:grid-cols-[2rem_minmax(0,1fr)] max-md:gap-x-3.5">
      <Node n={n} state={state} />
      <section aria-labelledby={`${id}-h`} className="min-w-0">
        <div
          className={cn(
            "flex flex-wrap items-start justify-between gap-x-10 gap-y-2",
            !open && "items-baseline gap-x-4 gap-y-1 rounded-lg border bg-card px-4 py-3 shadow-xs",
          )}
        >
          <div className={cn("min-w-0", !open && "flex flex-wrap items-baseline gap-x-4 gap-y-1 max-md:flex-col max-md:gap-y-0.5")}>
            <h2
              ref={heading}
              id={`${id}-h`}
              tabIndex={-1}
              className={cn(
                "font-heading text-balance outline-none",
                open ? "text-[1.75rem] leading-9 font-medium tracking-[-0.01em] max-md:text-[1.375rem] max-md:leading-[1.875rem]" : "text-xl leading-7 font-semibold",
              )}
            >
              <span className="sr-only">{`${name}${open && title !== area ? ": " : ""}`}</span>
              {open ? (title !== area ? title : <span aria-hidden="true">{area}</span>) : <span aria-hidden="true">{area}</span>}
            </h2>
            {open ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm">
                {title !== area && <b className="font-semibold">{area}</b>}
                {status}
              </div>
            ) : (
              <p className="meta max-w-[72ch]">{line}</p>
            )}
          </div>
          <div className={cn("flex items-start gap-6", !open && "ml-auto items-center", open && "max-md:w-full")}>
            {open && figure && <div className="max-w-64 text-right max-md:max-w-none max-md:text-left">{figure}</div>}
            {toggles && (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`${id}-body`}
                aria-label={`${open ? "Fold" : "Open"} ${area}`}
                onClick={() => setOpened(!open)}
                className="inline-flex min-h-6 items-center rounded-sm text-[0.8125rem] text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                {open ? "Fold" : "Open"}
              </button>
            )}
          </div>
        </div>
        <div id={`${id}-body`} hidden={!open} className="mt-5 max-md:mt-4">
          {children}
        </div>
      </section>
    </li>
  );
}

/** The large number at a phase's right with its words beside it ("$58,800 · most cash to Dana, from Harbor"). */
export function Figure({ value, words }: { value: string; words: string }) {
  return (
    <>
      <b className="block font-heading text-[2.5rem] leading-[2.75rem] font-medium tracking-[-0.02em] tabular-nums max-md:text-[1.75rem] max-md:leading-[2.125rem]">{value}</b>
      <span className="meta mt-0.5 block">{words}</span>
    </>
  );
}

// "More" (spec §17.1 item 6): the generic sections behind one button, folded. "#more" or "#history" opens it.
export function More({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    const fromHash = () => {
      if (!["#more", "#history", "#tasks"].includes(window.location.hash)) return;
      setOpen(true);
      const target = window.location.hash;
      requestAnimationFrame(() => document.querySelector(target === "#more" ? "#more" : target)?.scrollIntoView({ block: "start" }));
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  return (
    <section id="more" aria-labelledby={`${id}-h`} className="scroll-mt-24 border-t pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={`${id}-h`} className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">
          More
        </h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => setOpen(!open)}
          className="inline-flex min-h-6 items-center rounded-sm text-sm underline underline-offset-4 hover:text-muted-foreground"
        >
          {open ? "Fold" : "Show tasks, appointments, invoices, fields and the full history"}
        </button>
      </div>
      <div id={`${id}-body`} hidden={!open} className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        {children}
      </div>
    </section>
  );
}
