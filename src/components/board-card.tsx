"use client";

import { EllipsisVertical } from "lucide-react";
import type { DragEvent } from "react";
import { RowLink } from "@/components/row-link";
import { StatusBadge } from "@/components/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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

// how long the deal has been in this column, short enough to share the value's line with the owner and the menu
const daysWords = (days: number) => (days === 0 ? "here today" : `here ${days} ${days === 1 ? "day" : "days"}`);

// One deal (Task 98-2d): its name (the whole card opens it), the contact, the value with how long it has been in this stage, the owner's
// initials, and ⋮ "Move to…" with every other stage. It can be dragged to another column too; the menu needs no dragging (WCAG 2.5.7) and
// moves nothing until a stage is chosen (WCAG 3.2.2). A won or lost deal says so in a chip; an open one does not (every card on an open
// column is open). Three lines at most.
export function DealCard({ clientId, card, stages, pending, onMove, onDragStart, onDragEnd }: Props) {
  return (
    <li
      draggable={!pending}
      aria-busy={pending}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={`relative flex flex-col gap-0.5 rounded-md border bg-card px-3 py-2.5 shadow-xs transition-shadow hover:shadow-sm ${pending ? "opacity-70" : "cursor-grab"}`}
    >
      <RowLink href={`/clients/${clientId}/opportunities/${card.id}`} draggable={false} className="row-link w-fit text-[0.84375rem] leading-5 [overflow-wrap:anywhere] after:rounded-md">
        {card.name}
      </RowLink>
      {card.contact && <span className="text-[0.78125rem] leading-5 text-muted-foreground [overflow-wrap:anywhere]">{card.contact}</span>}
      {card.partner && <span className="text-[0.78125rem] leading-5 text-muted-foreground [overflow-wrap:anywhere]">{`from ${card.partner}`}</span>}
      <div className="mt-0.5 flex items-center justify-between gap-2">
        <span className="min-w-0 text-[0.78125rem] leading-5 text-muted-foreground">
          <span className="text-sm font-semibold text-foreground tabular-nums">{card.value}</span>
          {" · "}
          {daysWords(card.days)}
        </span>
        {/* above the card's link, so they keep their own hover and click */}
        <span className="relative z-10 flex shrink-0 items-center gap-1">
          {card.status !== "open" && (
            <span>
              <span className="sr-only">Status: </span>
              <StatusBadge status={card.status} />
            </span>
          )}
          {/* the owner's initials; the email is the accessible name, and the tooltip on hover (Task 86) */}
          {card.owner && (
            <span title={card.owner.email} className="inline-flex size-6 items-center justify-center rounded-full bg-secondary text-[0.6875rem] font-semibold">
              <span aria-hidden="true">{card.owner.initials}</span>
              <span className="sr-only">Owner: {card.owner.email}</span>
            </span>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              id={`move-${card.id}`}
              disabled={pending}
              aria-label={`${pending ? "Moving" : "Move"} ${card.name}`}
              title={`Move ${card.name}`}
              className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            >
              <EllipsisVertical aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64 max-w-(--available-width)">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Move to</DropdownMenuLabel>
                {stages
                  .filter((stage) => stage.id !== card.stage_id)
                  .map((stage) => (
                    <DropdownMenuItem key={stage.id} onClick={() => onMove(stage.id)}>
                      {stage.name}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
    </li>
  );
}
