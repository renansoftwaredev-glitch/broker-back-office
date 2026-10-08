"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DealCard } from "@/components/board-card";
import { FormError } from "@/components/text-field";
import { moveOpportunity } from "@/lib/actions/opportunities";
import { type BoardCard, type BoardStage, type Moves, stillPending, withMoves, without } from "@/lib/pipelines/board";

const STAGE_NOTE: Record<string, string> = { won: "Won stage", lost: "Lost stage" };

// One column per stage. A deal moves by dragging its card to another column (native drag and drop) or with the stage
// list and Move button on the card. The card moves at once; if the server refuses, the card is dropped back to what
// the server has and the board is read again. A card whose move is on its way cannot be moved again.
export function PipelineBoard({ clientId, stages, cards: saved }: { clientId: number; stages: BoardStage[]; cards: BoardCard[] }) {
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
      <p className="text-sm text-muted-foreground">Drag a deal to another stage, or choose a stage on its card and press Move.</p>
      <p role="status" className="sr-only">{announcement}</p>
      <FormError id="board-error" message={error} />
      {/* relative: the hidden labels inside are positioned against this box, so they scroll with it and never widen the page */}
      <div className="relative flex gap-3 overflow-x-auto pb-2">
        {stages.map((stage) => {
          const inStage = cards.filter((card) => card.stage_id === stage.id);
          return (
            <section
              key={stage.id}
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
              className={`flex min-h-40 w-80 shrink-0 flex-col gap-2 rounded-lg border p-2 ${over === stage.id ? "ring-2 ring-ring" : ""}`}
            >
              <div>
                <h2 id={`column-${stage.id}`} className="font-medium">{stage.name}</h2>
                <p className="text-xs text-muted-foreground">
                  {inStage.length} {inStage.length === 1 ? "deal" : "deals"}
                  {STAGE_NOTE[stage.kind] ? `, ${STAGE_NOTE[stage.kind]}` : ""}
                </p>
              </div>
              {inStage.length > 0 && (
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
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
