import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { AppLink } from "@/components/app-link";
import { HQ_WORDS, phaseLine } from "@/components/funding/hq/words";
import { plural } from "@/lib/format";
import type { Part } from "@/lib/funding/headline";
import type { HqRoute } from "@/lib/funding/hq";
import { type Phase, PHASE_NAMES, PHASES } from "@/lib/funding/phases";
import { usd } from "@/lib/proposals/figure";

// Funding HQ's headline card (Task F1-9, funding spec §17.2 item 2): the month's sentence (the page's second heading), the facts line, and
// the route, counted in SQL over every open file (funding_hq_route). Each stop is one link to the deals board at that phase's stages, and
// names itself for a screen reader ("Phase 2 of 6, Documents, needs you: 5 open files"). A stop with a stuck file needs you: an amber ring
// with an alert badge and its line in amber words; every other stop is a plain ring with its count. Six across while the card is 42rem
// wide or more (a container query: a phone, and 200% text, get the list down the card). Server component: words only reach the browser.
export function HqHeadline({ sentence, facts, route, boardHref }: { sentence: string; facts: Part[][]; route: HqRoute; boardHref: (phase: Phase) => string }) {
  return (
    <section aria-labelledby="hq-headline" className="@container rounded-xl border bg-card px-10 py-8 shadow-sm inset-shadow-edge max-md:px-4 max-md:py-5">
      <h2 id="hq-headline" className="font-heading text-[3.25rem] leading-[3.625rem] font-medium tracking-[-0.03em] text-balance max-md:text-[2.125rem] max-md:leading-10">
        {sentence}
      </h2>
      <p className="mt-3 max-w-[48rem] text-[1.0625rem] leading-[1.625rem] text-muted-foreground max-md:text-[0.9375rem] max-md:leading-6">
        {facts.map((parts, i) => (
          <span key={i}>
            {i > 0 && " "}
            {parts.map((p, j) => {
              const text = p.strong ? <b key={j} className="font-semibold text-foreground tabular-nums">{p.text}</b> : <span key={j}>{p.text}</span>;
              // UI-1 (EN858): "1 file is open" opens the open files
              return p.href ? <AppLink key={j} href={p.href} className="text-foreground">{text}</AppLink> : text;
            })}
          </span>
        ))}
      </p>
      <ol aria-label={HQ_WORDS.routeLabel} className="mt-9 grid grid-cols-6 max-md:mt-5 @max-2xl:grid-cols-1">
        {PHASES.map((key, i) => {
          const p = route.phases.find((x) => x.phase === key) ?? { phase: key, files: 0, asked_cents: 0, stages: [], stuck: 0, oldest_days: null };
          const needs = p.stuck > 0;
          const last = i === PHASES.length - 1;
          return (
            <li
              key={key}
              className={cn(
                "relative",
                // the line to the next stop: across from 42rem, down the card below it
                !last &&
                  "before:absolute before:h-0.5 before:bg-border @2xl:before:top-[1.0625rem] @2xl:before:right-0 @2xl:before:left-9 @max-2xl:before:top-9 @max-2xl:before:bottom-0 @max-2xl:before:left-[1.0625rem] @max-2xl:before:h-auto @max-2xl:before:w-0.5",
              )}
            >
              <Link
                href={boardHref(key)}
                className="group flex min-h-11 flex-col gap-0.5 rounded-md pr-4 focus-visible:outline-offset-2 @max-2xl:grid @max-2xl:grid-cols-[2.25rem_minmax(0,1fr)] @max-2xl:gap-x-3 @max-2xl:pr-0 @max-2xl:pb-3.5"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative z-[1] mb-2.5 flex size-9 shrink-0 items-center justify-center rounded-full border-2 bg-card font-heading text-base font-semibold @max-2xl:row-span-3 @max-2xl:mb-0",
                    needs ? "border-warning bg-warning-soft text-warning" : "border-foreground text-foreground",
                  )}
                >
                  {p.files}
                  {needs && <CircleAlert className="absolute -top-1.5 -right-1.5 size-4 rounded-full bg-card text-warning" strokeWidth={2.5} />}
                </span>
                <span className="text-[0.9375rem] leading-[1.375rem] font-semibold group-hover:underline group-hover:underline-offset-4">
                  {/* one run of words for a screen reader: an sr-only span beside the visible name would read "Documents , needs you" */}
                  <span className="sr-only">{`Phase ${i + 1} of 6, ${PHASE_NAMES[key]}${needs ? ", needs you" : ""}: ${plural(p.files, "open file")}, `}</span>
                  <span aria-hidden="true">{PHASE_NAMES[key]}</span>
                </span>
                <span className="font-heading text-lg leading-6 font-medium tabular-nums">
                  {usd(p.asked_cents)}
                  <span className="sr-only"> asked, </span>
                </span>
                <span className={cn("meta flex items-center gap-1", needs && "font-semibold text-warning")}>
                  {needs && <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />}
                  {phaseLine(p, route.funded_month.files)}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
