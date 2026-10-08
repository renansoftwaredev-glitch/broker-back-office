import { CircleCheck, CircleX, type LucideIcon } from "lucide-react";
import { formatMoney } from "@/lib/format";
import type { BoardStage, StageTotal } from "@/lib/pipelines/board";

const KIND_ICON: Record<string, { Icon: LucideIcon; tone: string }> = {
  won: { Icon: CircleCheck, tone: "text-success" },
  lost: { Icon: CircleX, tone: "text-destructive" },
};

// One card with an equal cell per stage: its name, its total and its deal count, each cell a link to the stage's column
// (the columns carry id="col-<stageId>"). Every cell is at least 7 rem wide; below that the rail scrolls inside its own card,
// never the page. The totals come from the caller: the board's own deals, or the server's once those exist (parity Tasks 28 and 29).
export function StageRail({ stages, totals }: { stages: BoardStage[]; totals: StageTotal[] }) {
  const byStage = new Map(totals.map((total) => [total.stage_id, total]));
  return (
    <nav aria-label="Jump to stage" className="card overflow-x-auto">
      <ul className="grid grid-flow-col auto-cols-[minmax(7rem,1fr)] divide-x">
        {stages.map((stage) => {
          const total = byStage.get(stage.id) ?? { deals: 0, value_cents: 0 };
          const kind = KIND_ICON[stage.kind];
          return (
            <li key={stage.id} className="min-w-0">
              <a href={`#col-${stage.id}`} className="flex h-full min-w-0 flex-col gap-0.5 px-3 py-2.5 hover:bg-accent focus-visible:-outline-offset-2">
                <span className="flex min-w-0 items-center gap-1 text-[0.78125rem] text-muted-foreground">
                  {kind && <kind.Icon aria-hidden="true" className={`size-3.5 shrink-0 ${kind.tone}`} />}
                  <span className="truncate" title={stage.name}>{stage.name}</span>
                </span>
                <span className="text-[0.9375rem] font-semibold tabular-nums [overflow-wrap:anywhere]">{formatMoney(total.value_cents)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {total.deals} {total.deals === 1 ? "deal" : "deals"}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
