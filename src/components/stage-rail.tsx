import { Check, CircleCheck, CircleX } from "lucide-react";

type RailStage = { id: number; name: string; kind: string };

// Where a deal sits in its pipeline (Task 98-2c): one segment per stage in pipeline order, the ones before the deal's stage filled, its
// own in brass, and a sentence that says it in words ("Now: New Lead. Stage 1 of 6. Next: Dispatched"). The won and lost stages come last
// with their icon. Under 768 px the stage names under the segments go; the sentence carries them. An ordered list, the deal's stage marked
// with aria-current="step", so a screen reader hears the same order. (The board's old summary strip of this name is gone: Task 98-2d.)
// `slim` (the funding deal page, F1-6a fix round 1, EN654 (g)): the bar alone under the header, no card; its sentence and the stage names
// for screen readers only (the header's line already says "Stage: Decisions In, day 2").
// Task QF-2 (QA-1 F3): a won deal fills the open stages up to and through the one it left from (`leftFrom`, stageLeftFrom), a lost deal only
// those before it, and none when that is not known: never every open stage, so a file closed at New Application never reads as one that
// reached Closing.
export function StageRail({ stages, current, next, leftFrom = null, slim = false }: {
  stages: RailStage[];
  current: number;
  next: RailStage | null;
  leftFrom?: number | null;
  slim?: boolean;
}) {
  const open = stages.filter((s) => s.kind === "open");
  const here = stages.find((s) => s.id === current);
  const at = stages.findIndex((s) => s.id === current);
  const step = open.findIndex((s) => s.id === current);
  const left = stages.findIndex((s) => s.id === leftFrom && s.kind === "open");
  return (
    <section aria-label="Where this deal is" className={slim ? "flex flex-col gap-1.5" : "card flex flex-col gap-3 px-5 py-4 max-md:px-4"}>
      <h2 className={slim ? "sr-only" : "flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm"}>
        <span className="font-semibold">Now: {here?.name ?? "No stage"}</span>
        <span className="font-normal text-muted-foreground">
          {here?.kind === "won" ? "Won" : here?.kind === "lost" ? "Lost" : step >= 0 ? `Stage ${step + 1} of ${open.length}` : ""}
          {next ? ` · Next: ${next.name}` : ""}
        </span>
      </h2>
      <ol aria-label="Stages in order" className="grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-1">
        {stages.map((stage, index) => {
          // a won deal went through the stage it left from; a lost one did not (QF-2 review M1, QA-1 F3)
          const passed = here?.kind === "open" ? index < at : stage.kind === "open" && (here?.kind === "won" ? index <= left : index < left);
          const now = stage.id === current;
          const Icon = stage.kind === "won" ? CircleCheck : stage.kind === "lost" ? CircleX : passed ? Check : null;
          return (
            <li key={stage.id} aria-current={now ? "step" : undefined} className="flex min-w-0 flex-col gap-1.5">
              <span
                aria-hidden="true"
                className={`h-1.5 rounded-full ${now ? (stage.kind === "lost" ? "bg-destructive" : stage.kind === "won" ? "bg-success" : "bg-brand") : passed ? "bg-success/45" : "bg-secondary"}`}
              />
              <span
                title={stage.name}
                className={`flex min-w-0 items-start gap-1 text-xs leading-4 max-md:sr-only ${slim ? "sr-only" : ""} ${now ? "font-semibold text-foreground" : "text-muted-foreground"}`}
              >
                {Icon && <Icon aria-hidden="true" className={`mt-px size-3 shrink-0 ${stage.kind === "lost" ? "text-destructive" : "text-success"}`} />}
                <span className="line-clamp-2 [overflow-wrap:anywhere]">{stage.name}</span>
                {passed && stage.kind === "open" && <span className="sr-only"> (done)</span>}
                {now && <span className="sr-only"> (this deal is here)</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// The stage a closed deal left from: the newest move into its stage in its history (newest first); null when none says. ponytail: the deal
// page reads its newest 100 activities, so a move older than that reads as not known.
export function stageLeftFrom(history: readonly { type: string; body: unknown }[], current: number): number | null {
  for (const a of history) {
    if (a.type !== "stage_change" || typeof a.body !== "object" || a.body === null) continue;
    const { from_stage_id: from, to_stage_id: to } = a.body as Record<string, unknown>;
    if (to === current) return typeof from === "number" ? from : null;
  }
  return null;
}
