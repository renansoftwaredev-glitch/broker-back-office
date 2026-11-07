import type { ReactNode } from "react";
import { HeadlineCard } from "@/components/funding/deal/headline-card";
import { PhaseItem } from "@/components/funding/deal/phase";
import { Route } from "@/components/funding/deal/route";
import type { HeadlineAction, Part, phaseLines } from "@/lib/funding/headline";
import { type Phase, PHASE_NAMES, PHASES, type StopState } from "@/lib/funding/phases";

export type PhaseView = { title: string; status?: ReactNode; figure?: ReactNode; content: ReactNode };

// The funding deal page in look C, "The route" (spec §17.1, F1-6a): one column, top to bottom: the header, the stage rail (the stage
// itself, so staff see when it and the route differ), the headline card with the route, the six phases as numbered stops down a line
// (open or folded by §17.0's rule), the file so far and More. The page loads the data and builds each phase's content.
export function FundingDeal({ header, rail, headline, hrefs, current, stops, lines, phases, fileSoFar, more }: {
  header: ReactNode;
  rail: ReactNode;
  headline: { sentence: string[]; facts: Part[][]; actions: HeadlineAction[] };
  hrefs: { call: string | null; email: string | null; programs: string };
  current: Phase | null;
  stops: { phase: Phase; state: StopState; open: boolean }[];
  lines: ReturnType<typeof phaseLines>;
  phases: Record<Phase, PhaseView>;
  fileSoFar: ReactNode;
  more: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex min-w-0 flex-col gap-4">
        {header}
        {rail}
      </div>
      <HeadlineCard
        {...headline}
        hrefs={hrefs}
        route={<Route stops={stops} current={current} lines={Object.fromEntries(PHASES.map((p) => [p, lines[p].stop])) as Record<Phase, string>} />}
      />
      <ol
        aria-label="The file's phases"
        className="relative mt-11 flex flex-col gap-10 before:absolute before:top-4 before:bottom-4 before:left-[1.3125rem] before:w-0.5 before:bg-border max-md:mt-8 max-md:gap-8 max-md:before:left-[0.9375rem]"
      >
        {stops.map(({ phase, state, open }) => {
          const view = phases[phase];
          return (
            <PhaseItem
              key={phase}
              n={PHASES.indexOf(phase) + 1}
              phase={phase}
              area={PHASE_NAMES[phase]}
              title={view.title}
              state={state}
              open={open}
              line={state === "later" ? (lines[phase].opens ?? lines[phase].folded) : lines[phase].folded}
              status={view.status}
              figure={view.figure}
            >
              {view.content}
            </PhaseItem>
          );
        })}
      </ol>
      {fileSoFar}
      {more}
    </div>
  );
}
