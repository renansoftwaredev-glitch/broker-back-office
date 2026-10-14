"use client";

import { type DragEvent, useState } from "react";
import { AppLink } from "@/components/app-link";
import { StatusBadge } from "@/components/status-badge";
import { control } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import type { BoardCard, BoardStage } from "@/lib/pipelines/board";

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
      className={`relative flex flex-col gap-1 rounded-md border bg-card p-3 shadow-xs ${pending ? "opacity-70" : "cursor-grab"}`}
    >
      <AppLink href={`/clients/${clientId}/opportunities/${card.id}`} draggable={false} className="w-fit text-[0.84375rem] leading-5 font-medium">
        {card.name}
      </AppLink>
      {card.contact && <span className="text-[0.78125rem] leading-5 text-muted-foreground">{card.contact}</span>}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-sm font-semibold tabular-nums">{card.value}</span>
        <span className="flex items-center gap-1.5">
          {/* the owner's initials; the email is the accessible name, and the tooltip on hover (Task 86) */}
          {card.owner && (
            <span title={card.owner.email} className="inline-flex size-6 items-center justify-center rounded-full bg-muted text-[0.6875rem] font-semibold">
              <span aria-hidden="true">{card.owner.initials}</span>
              <span className="sr-only">Owner: {card.owner.email}</span>
            </span>
          )}
          <span>
            <span className="sr-only">Status: </span>
            <StatusBadge status={card.status} />
          </span>
        </span>
      </div>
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
          title={stages.find((option) => option.id === chosen)?.name}
          className={`h-9 w-full text-ellipsis ${control}`}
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
