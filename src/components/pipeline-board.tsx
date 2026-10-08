"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError } from "@/components/text-field";
import { moveOpportunity } from "@/lib/actions/opportunities";
import { type BoardCard, type BoardStage, moveCard, statusLabel } from "@/lib/pipelines/board";

const STAGE_NOTE: Record<string, string> = { won: "Won stage", lost: "Lost stage" };

// One column per stage. A deal moves by dragging its card to another column (native drag and drop) or with the
// stage list on the card, which works from the keyboard and needs no dragging (WCAG 2.5.7). The card moves at once
// and goes back, with the error shown, if the move is refused.
export function PipelineBoard({ clientId, stages, cards: saved }: { clientId: number; stages: BoardStage[]; cards: BoardCard[] }) {
  const router = useRouter();
  const [cards, setCards] = useState(saved);
  const [seen, setSeen] = useState(saved);
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const dragging = useRef<number | null>(null);
  const refocus = useRef<number | null>(null);

  // New data from the server replaces what the board shows.
  if (seen !== saved) {
    setSeen(saved);
    setCards(saved);
  }

  // A card that moves to another column is drawn again there, so a keyboard user's focus is put back on its stage list.
  useEffect(() => {
    if (refocus.current === null) return;
    document.getElementById(`stage-${refocus.current}`)?.focus();
    refocus.current = null;
  });

  async function move(id: number, stageId: number, fromKeyboard: boolean) {
    const before = cards.find((card) => card.id === id);
    const stage = stages.find((s) => s.id === stageId);
    if (!before || !stage || before.stage_id === stageId) return;
    setError(null);
    setCards((current) => moveCard(current, id, stage));
    if (fromKeyboard) refocus.current = id;
    let failure: string | null = null;
    try {
      const result = await moveOpportunity(id, stageId);
      if (!result.ok) failure = result.error;
    } catch {
      failure = "Could not reach the server. Check your connection and try again.";
    }
    if (failure) {
      setCards((current) => current.map((card) => (card.id === id ? before : card)));
      if (fromKeyboard) refocus.current = id;
      setAnnouncement("");
      setError(`${before.name} was not moved. ${failure}`);
      return;
    }
    setAnnouncement(`Moved ${before.name} to ${stage.name}.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">Drag a deal to another stage, or use the stage list on its card.</p>
      <p role="status" className="sr-only">{announcement}</p>
      <FormError id="board-error" message={error} />
      <div className="flex gap-3 overflow-x-auto pb-2">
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
              className={`flex min-h-40 w-64 shrink-0 flex-col gap-2 rounded-lg border p-2 ${over === stage.id ? "ring-2 ring-ring" : ""}`}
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
                    <li
                      key={card.id}
                      draggable
                      onDragStart={(event) => {
                        dragging.current = card.id;
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", String(card.id)); // some browsers start no drag without data
                      }}
                      onDragEnd={() => {
                        dragging.current = null;
                        setOver(null);
                      }}
                      className="flex cursor-grab flex-col gap-1 rounded-md border bg-background p-3 text-sm"
                    >
                      <AppLink href={`/clients/${clientId}/opportunities/${card.id}`} draggable={false} className="w-fit font-medium">
                        {card.name}
                      </AppLink>
                      {card.contact && <span className="text-muted-foreground">{card.contact}</span>}
                      <span>{card.value}</span>
                      <span>
                        Status: <strong className={card.status === "open" ? "font-normal" : undefined}>{statusLabel(card.status)}</strong>
                      </span>
                      <label htmlFor={`stage-${card.id}`} className="sr-only">Stage for {card.name}</label>
                      <select
                        id={`stage-${card.id}`}
                        value={card.stage_id}
                        onChange={(event) => void move(card.id, Number(event.target.value), true)}
                        className="h-8 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        {stages.map((option) => (
                          <option key={option.id} value={option.id}>{option.name}</option>
                        ))}
                      </select>
                    </li>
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
