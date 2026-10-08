"use client";

import { type DragEvent, useState } from "react";
import { AppLink } from "@/components/app-link";
import { Button } from "@/components/ui/button";
import { type BoardCard, type BoardStage, statusLabel } from "@/lib/pipelines/board";

type Props = {
  clientId: number;
  card: BoardCard;
  stages: BoardStage[];
  /** The deal's move is on its way: the card cannot be dragged or moved again until it is answered. */
  pending: boolean;
  onMove: (stageId: number) => void;
  onDragStart: (event: DragEvent<HTMLLIElement>) => void;
  onDragEnd: () => void;
};

// One deal. It can be dragged to another column, or moved with its stage list and Move button, which needs no
// dragging (WCAG 2.5.7) and sends nothing while the list is being arrowed through (WCAG 3.2.2).
export function DealCard({ clientId, card, stages, pending, onMove, onDragStart, onDragEnd }: Props) {
  const [chosen, setChosen] = useState(card.stage_id);
  const [wasPending, setWasPending] = useState(pending);
  // A move was answered (done, or refused and dropped): the list starts again from the stage the card is in, so a
  // refused stage is never left chosen with Move ready to press.
  if (wasPending !== pending) {
    setWasPending(pending);
    if (!pending) setChosen(card.stage_id);
  }
  return (
    <li
      draggable={!pending}
      aria-busy={pending}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={`relative flex flex-col gap-1 rounded-md border bg-background p-3 text-sm ${pending ? "opacity-70" : "cursor-grab"}`}
    >
      <AppLink href={`/clients/${clientId}/opportunities/${card.id}`} draggable={false} className="w-fit font-medium">
        {card.name}
      </AppLink>
      {card.contact && <span className="text-muted-foreground">{card.contact}</span>}
      <span>{card.value}</span>
      <span>
        Status: <strong className={card.status === "open" ? "font-normal" : undefined}>{statusLabel(card.status)}</strong>
      </span>
      <form
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending && chosen !== card.stage_id) onMove(chosen);
        }}
        className="mt-1 flex flex-col gap-2"
      >
        <label htmlFor={`stage-${card.id}`} className="sr-only">Stage for {card.name}</label>
        <select
          id={`stage-${card.id}`}
          value={chosen}
          disabled={pending}
          onChange={(event) => setChosen(Number(event.target.value))}
          className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:opacity-50"
        >
          {stages.map((option) => (
            <option key={option.id} value={option.id}>{option.name}</option>
          ))}
        </select>
        <Button type="submit" variant="outline" size="sm" disabled={pending || chosen === card.stage_id} aria-label={`${pending ? "Moving" : "Move"} ${card.name}`} className="w-fit">
          {pending ? "Moving…" : "Move"}
        </Button>
      </form>
    </li>
  );
}
