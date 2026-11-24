import { cn } from "cn";
import { Node, STATE_WORDS, StateTag } from "@/components/funding/deal/node";
import { type Phase, PHASES, phaseName, type StopState } from "@/lib/funding/phases";

// The route inside the headline card (spec §17.0, §17.7): an ordered list of the six phases, each with its state named for a screen reader
// ("Phase 3 of 6, Review, needs you") and its line. Six across while the card is 42rem wide or more (a container query: a phone, and 200%
// text, get the vertical list), with a line between the stops. The current stop and one that needs you also say so in words on their
// line ("Now", "Needs you"; EN654 (b)). `lines`: each stop's line, a passed stop's already the one that says how it passed.
// `current`: the current phase (null: a lost file, which marks none). `funded`: Mark funded is done, or the file is lost (F2-M), so the
// sixth stop reads Funded, not Closing (C587).
export function Route({ stops, current, funded, lines }: { stops: { phase: Phase; state: StopState }[]; current: Phase | null; funded: boolean; lines: Record<Phase, string> }) {
  const label = current === null ? "The file's route: closed" : `The file's route, phase ${PHASES.indexOf(current) + 1} of 6`;
  return (
    <ol aria-label={label} className="mt-9 grid grid-cols-6 max-md:mt-5 @max-2xl:grid-cols-1">
      {stops.map(({ phase, state }, i) => {
        const n = PHASES.indexOf(phase) + 1;
        const last = i === stops.length - 1;
        return (
          <li
            key={phase}
            aria-current={phase === current ? "step" : undefined}
            className={cn(
              "relative flex flex-col gap-0.5 pr-4",
              // the line to the next stop: across from 768 px, down on a phone
              !last &&
                "before:absolute before:h-0.5 before:bg-border @2xl:before:top-[1.0625rem] @2xl:before:right-0 @2xl:before:left-9 @max-2xl:before:top-9 @max-2xl:before:bottom-0 @max-2xl:before:left-[1.0625rem] @max-2xl:before:h-auto @max-2xl:before:w-0.5",
              !last && state === "done" && "before:bg-success",
              "@max-2xl:grid @max-2xl:grid-cols-[2.25rem_minmax(0,1fr)] @max-2xl:gap-x-3 @max-2xl:pr-0 @max-2xl:pb-3.5",
            )}
          >
            <span className="mb-2.5 @max-2xl:row-span-2 @max-2xl:mb-0">
              <Node n={n} state={state} size="sm" />
            </span>
            <span className={cn("text-[0.9375rem] leading-[1.375rem] font-semibold", state === "current" && "text-brand-strong", state === "closed" && "text-muted-foreground")}>
              <span className="sr-only">{`Phase ${n} of 6, `}</span>
              {phaseName(phase, funded)}
              <span className="sr-only">{`, ${STATE_WORDS[state]}: `}</span>
            </span>
            <span className="meta flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <StateTag state={state} />
              {lines[phase]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
