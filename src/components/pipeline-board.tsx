"use client";

import { CircleCheck, CircleX, Inbox, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DealCard } from "@/components/board-card";
import { StageRail } from "@/components/stage-rail";
import { FormError } from "@/components/text-field";
import { moveOpportunity } from "@/lib/actions/opportunities";
import { formatMoney } from "@/lib/format";
import { type BoardCard, type BoardStage, type Moves, stageTotals, stillPending, withMoves, without } from "@/lib/pipelines/board";

// What a column's total counts, and the icon a won or lost stage carries (the words keep status from resting on the icon).
const KIND: Record<string, { qualifier: string; Icon?: LucideIcon; tone?: string }> = {
  open: { qualifier: "open value" },
  won: { qualifier: "won value", Icon: CircleCheck, tone: "text-success" },
  lost: { qualifier: "lost value", Icon: CircleX, tone: "text-destructive" },
};

// One column per stage. A deal moves by dragging its card to another column (native drag and drop) or with the stage
// list and Move button on the card. The card moves at once; if the server refuses, the card is dropped back to what
// the server has and the board is read again. A card whose move is on its way cannot be moved again.
// `note`: what the totals leave out, shown under the stage rail.
export function PipelineBoard({ clientId, stages, cards: saved, note }: { clientId: number; stages: BoardStage[]; cards: BoardCard[]; note: string | null }) {
  const router = useRouter();
  const [moves, setMoves] = useState<Moves>({});
  const [seen, setSeen] = useState(saved);
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const dragging = useRef<number | null>(null);
  const refocus = useRef<number | null>(null);

  // New data from the server has caught up with the moves it answered.
  if (seen !== saved) {
    setSeen(saved);
    setMoves(stillPending(moves));
  }
  const cards = withMoves(saved, moves);
  // Counted from the cards as they are drawn, so the rail and the column headers follow a move at once.
  const totals = stageTotals(stages, cards);

  // A card that moves to another column is drawn again there, and its controls are off while the move is on its way.
  // Once it is answered, focus goes back to the card's stage list.
  useEffect(() => {
    const id = refocus.current;
    if (id === null || moves[id]?.pending) return;
    document.getElementById(`stage-${id}`)?.focus();
    refocus.current = null;
  });

  async function move(id: number, stageId: number, fromCard: boolean) {
    const card = cards.find((c) => c.id === id);
    const stage = stages.find((s) => s.id === stageId);
    if (!card || !stage || card.stage_id === stageId || moves[id]?.pending) return;
    setError(null);
    setAnnouncement("");
    setMoves((current) => ({ ...current, [id]: { stage, pending: true } }));
    if (fromCard) refocus.current = id;
    let failure: string | null = null;
    let answered = true;
    try {
      const result = await moveOpportunity(id, stageId);
      if (!result.ok) failure = result.error;
    } catch {
      failure = "Could not reach the server. Check your connection and try again.";
      answered = false;
    }
    if (failure) {
      setMoves((current) => without(current, id));
      setError(`${card.name} was not moved. ${failure}`);
    } else {
      setMoves((current) => ({ ...current, [id]: { stage, pending: false } }));
      setAnnouncement(`Moved ${card.name} to ${stage.name}.`);
    }
    if (answered) router.refresh(); // with no answer there is nothing to read, and a failed read would reload the page
  }

  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="sr-only">{announcement}</p>
      <FormError id="board-error" message={error} />
      <StageRail stages={stages} totals={totals} />
      {note && <p className="meta">{note}</p>}
      <p className="meta">Drag a deal to another stage, or choose a stage on its card and press Move.</p>
      {/* relative: the hidden labels inside are positioned against this box, so they scroll with it and never widen the page */}
      <div className="relative flex gap-3 overflow-x-auto pb-2">
        {stages.map((stage, index) => {
          const inStage = cards.filter((card) => card.stage_id === stage.id);
          const total = totals[index]!; // stageTotals returns the stages in the order given
          const kind = KIND[stage.kind] ?? KIND.open!;
          return (
            <section
              key={stage.id}
              id={`col-${stage.id}`}
              aria-labelledby={`column-${stage.id}`}
              onDragOver={(event) => {
                if (dragging.current === null) return;
                event.preventDefault(); // allows the drop
                event.dataTransfer.dropEffect = "move";
                setOver(stage.id);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                const id = dragging.current;
                dragging.current = null;
                setOver(null);
                if (id !== null) void move(id, stage.id, false);
              }}
              className={`flex min-h-40 w-64 shrink-0 flex-col gap-3 rounded-lg border bg-muted p-3 ${over === stage.id ? "ring-2 ring-ring" : ""}`}
            >
              <div className="flex flex-col gap-1">
                {/* two lines are kept for the name, so the totals line up from column to column */}
                <div className="flex min-h-10 items-start justify-between gap-2">
                  <h2 id={`column-${stage.id}`} className="flex items-start gap-1.5 text-[0.84375rem] leading-5 font-semibold">
                    {kind.Icon && <kind.Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${kind.tone}`} />}
                    {stage.name}
                  </h2>
                  <span className="shrink-0 rounded-full border bg-card px-2 text-xs leading-5 font-medium tabular-nums">
                    {total.deals}
                    <span className="sr-only"> {total.deals === 1 ? "deal" : "deals"}</span>
                  </span>
                </div>
                <p className="flex items-baseline gap-1.5">
                  <span className="text-[0.9375rem] font-semibold tabular-nums">{formatMoney(total.value_cents)}</span>
                  <span className="meta">{kind.qualifier}</span>
                </p>
              </div>
              {inStage.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {inStage.map((card) => (
                    <DealCard
                      key={card.id}
                      clientId={clientId}
                      card={card}
                      stages={stages}
                      pending={moves[card.id]?.pending ?? false}
                      onMove={(stageId) => void move(card.id, stageId, true)}
                      onDragStart={(event) => {
                        dragging.current = card.id;
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", String(card.id)); // some browsers start no drag without data
                      }}
                      onDragEnd={() => {
                        dragging.current = null;
                        setOver(null);
                      }}
                    />
                  ))}
                </ul>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-input px-3 py-6 text-center">
                  <Inbox aria-hidden="true" className="mb-1 size-5 text-muted-foreground" />
                  <p className="text-[0.8125rem] font-medium">No deals at this stage</p>
                  <p className="meta">Drag a deal here, or choose a stage on any card and press Move.</p>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
