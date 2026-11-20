import type { ReactNode } from "react";
import { HeadlineCard } from "@/components/funding/deal/headline-card";
import { PhaseItem } from "@/components/funding/deal/phase";
import { Route } from "@/components/funding/deal/route";
import type { HeadlineAction, Part, phaseLines } from "@/lib/funding/headline";
import { type Phase, PHASES, phaseName, type StopState } from "@/lib/funding/phases";

export type PhaseView = { title: string; status?: ReactNode; figure?: ReactNode; content: ReactNode };

// The funding deal page in look C, "The route" (spec §17.1, F1-6a): one column, top to bottom: the header (its line names the phase and the
// stage, so staff see when the stage and the route differ; UI-1 took the stage rail out), the headline card with the route, the six phases as numbered stops down a line
// (open or folded by §17.0's rule), the file so far and More. The page loads the data and builds each phase's content.
export function FundingDeal({ header, headline, hrefs, move = null, missing, current, funded, stops, lines, phases, fileSoFar, more }: {
  header: ReactNode;
  headline: { sentence: string[]; facts: Part[][]; actions: HeadlineAction[] };
  hrefs: { call: string | null; email: string | null; programs: string; renewal: string | null };
  move?: ReactNode; // F2-J (ruling EN941, 5): the headline's move, the header's own stage button (one rule, moveTarget)
  missing: ReactNode; // F1-6b: the Missing band, while the file still needs items (§17.1 item 3)
  current: Phase | null;
  funded: boolean; // the sixth phase reads Funded: Mark funded is done, or the file is lost (F2-M); else Closing (C587)
  stops: { phase: Phase; state: StopState; open: boolean }[];
  lines: ReturnType<typeof phaseLines>;
  phases: Record<Phase, PhaseView>;
  fileSoFar: ReactNode;
  more: ReactNode;
}) {
  // a passed stop says how it was passed; one ahead, folded, says when it opens
  const lineOf = (phase: Phase, state: StopState, kind: "stop" | "folded") =>
    state === "passed" ? (lines[phase].passed ?? lines[phase][kind]) : state === "later" && kind === "folded" ? (lines[phase].opens ?? lines[phase].folded) : lines[phase][kind];
  return (
    <div className="flex min-w-0 flex-col">
      {header}
      <HeadlineCard
        {...headline}
        hrefs={hrefs}
        move={move}
        route={<Route stops={stops} current={current} funded={funded} lines={Object.fromEntries(stops.map((s) => [s.phase, lineOf(s.phase, s.state, "stop")])) as Record<Phase, string>} />}
      />
      {missing}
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
              area={phaseName(phase, funded)}
              title={view.title}
              state={state}
              open={open}
              line={lineOf(phase, state, "folded")}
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
