"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cn } from "cn";
import { Node, STATE_WORDS, StateTag } from "@/components/funding/deal/node";
import type { Phase as PhaseKey, StopState } from "@/lib/funding/phases";

// A link to "#<id>" asks for that part of the page: once it is open, the fragment comes off the address (as the record header does for its
// panels), so pressing the same link again works after the person folded it (fix round 1, review m1).
function useFragment(ids: readonly string[], onIt: (id: string) => void) {
  const key = ids.join(" ");
  const latest = useRef(onIt);
  useEffect(() => {
    latest.current = onIt;
  });
  useEffect(() => {
    const fromHash = () => {
      const id = window.location.hash.slice(1);
      if (!id || !key.split(" ").includes(id)) return;
      latest.current(id);
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [key]);
}

// A phase of the deal page as a numbered stop down the line (spec §17.1 item 4, §17.7). Open, it shows its title, its area line (with
// "Now" or "Needs you" in words, EN654 (b)), its status, its figure and its content; folded, one line with its summary (or how it was
// passed, or when it opens) and Open, a button with aria-expanded that controls the content, always at the card's top right. The content
// is always on the page (hidden while folded), so a form keeps what was typed. A link to "#phase-<key>" opens the phase and brings it into
// view, focus on its heading (the headline card's actions). The heading names the phase's state for a screen reader ("Phase 4 of 6,
// Lenders, needs you: Who got the file").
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
  line: string; // the folded line: the summary, how it was passed, or when it opens
  status?: ReactNode; // the open phase's status, after its area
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

  useFragment([`phase-${phase}`], () => {
    setOpened(true);
    requestAnimationFrame(() => {
      heading.current?.scrollIntoView({ block: "start" });
      heading.current?.focus({ preventScroll: true });
    });
  });

  const name = `Phase ${n} of 6, ${area}, ${STATE_WORDS[state]}`;
  return (
    <li id={`phase-${phase}`} className="grid scroll-mt-24 grid-cols-[2.75rem_minmax(0,1fr)] items-start gap-x-8 max-md:grid-cols-[2rem_minmax(0,1fr)] max-md:gap-x-3.5">
      <Node n={n} state={state} />
      <section aria-labelledby={`${id}-h`} className="min-w-0">
        <div
          className={cn(
            "grid items-start",
            open
              ? "grid-cols-[minmax(0,1fr)_auto_auto] gap-x-6 gap-y-2 [grid-template-areas:'head_figure_toggle'] max-md:grid-cols-[minmax(0,1fr)_auto] max-md:[grid-template-areas:'head_toggle'_'figure_figure']"
              : "grid-cols-[minmax(0,1fr)_auto] gap-x-4 rounded-lg border bg-card px-4 py-3 shadow-xs [grid-template-areas:'head_toggle']",
          )}
        >
          <div className={cn("min-w-0 [grid-area:head]", !open && "flex flex-wrap items-baseline gap-x-4 gap-y-1 max-md:flex-col max-md:gap-y-0.5")}>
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
              {open && title !== area ? title : <span aria-hidden="true">{area}</span>}
            </h2>
            {open ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm">
                {title !== area && <b className="font-semibold">{area}</b>}
                <StateTag state={state} />
                {status}
              </div>
            ) : (
              <p className="meta max-w-[72ch]">{line}</p>
            )}
          </div>
          {open && figure && <div className="max-w-64 text-right [grid-area:figure] max-md:max-w-none max-md:text-left">{figure}</div>}
          {toggles && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={`${id}-body`}
              aria-label={`${open ? "Fold" : "Open"} ${area}`}
              onClick={() => setOpened(!open)}
              className="inline-flex min-h-6 items-center self-start rounded-sm text-[0.8125rem] text-muted-foreground underline underline-offset-4 [grid-area:toggle] hover:text-foreground"
            >
              {open ? "Fold" : "Open"}
            </button>
          )}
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

const MORE_PARTS = ["more", "history", "tasks", "invoices"] as const;

// "More" (spec §17.1 item 6): the generic sections behind one button, folded. "#more", "#history", "#tasks" or "#invoices" opens it and
// brings the part into view.
export function More({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  useFragment(MORE_PARTS, (part) => {
    setOpen(true);
    // a section's heading carries its id ("history-heading"); More itself is "more"
    requestAnimationFrame(() => document.getElementById(part === "more" ? part : `${part}-heading`)?.scrollIntoView({ block: "start" }));
  });
  return (
    <section id="more" aria-labelledby={`${id}-h`} aria-describedby={`${id}-d`} className="scroll-mt-24 border-t pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={`${id}-h`} className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">
          More
        </h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          aria-describedby={`${id}-d`}
          onClick={() => setOpen(!open)}
          className="inline-flex min-h-6 items-center rounded-sm text-sm underline underline-offset-4 hover:text-muted-foreground"
        >
          {open ? "Fold" : "Show more"}
        </button>
      </div>
      <p id={`${id}-d`} className="meta mt-1">
        Details, tasks, appointments, invoices, custom fields and the full history.
      </p>
      <div id={`${id}-body`} hidden={!open} className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        {children}
      </div>
    </section>
  );
}
