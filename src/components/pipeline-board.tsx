"use client";

import { CircleCheck, CircleX, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DealCard } from "@/components/board-card";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { moreDealCards, moveOpportunity } from "@/lib/actions/opportunities";
import { formatCount, formatMoney, plural } from "@/lib/format";
import { type BoardCard, type BoardStage, boardTotals, type Moves, olderAfterRefresh, type StageTotal, stillPending, withMoves, without } from "@/lib/pipelines/board";

// What a column's total counts, and the icon a won or lost stage carries (the words keep status from resting on the icon).
const KIND: Record<string, { qualifier: string; Icon?: LucideIcon; tone?: string }> = {
  open: { qualifier: "open value" },
  won: { qualifier: "won value", Icon: CircleCheck, tone: "text-success" },
  lost: { qualifier: "lost value", Icon: CircleX, tone: "text-destructive" },
};

// One column per stage, each header with its count and total (Task 98-2d: the summary strip above the columns is gone; it repeated them).
// A deal moves by dragging its card to another column (native drag and drop) or with its ⋮ "Move to…" menu. The card moves at once; if
// the server refuses, the card is dropped back to what the server has and the board is read again. A card whose move is on its way cannot
// be moved again. Task QF-4 (QA-2 SC1, SC3): each column's count and value are the server's over every deal of the pipeline (`totals`);
// it shows its newest cards (`cards`, 20 per column) and "Show more" brings the next 20, older than its last card, until every deal of
// the column is on the board.
// UI-1 (EN858): `phases` (a funding pipeline's, phaseGroups): the columns sit under their phase, its name the group's heading and its
// deals counted beside it; each stage keeps its own name, a level below. An empty column is one muted line and still takes a drop.
export function PipelineBoard({ clientId, pipelineId, stages, cards: saved, totals: counted, phases }: {
  clientId: number;
  pipelineId: number;
  stages: BoardStage[];
  cards: BoardCard[];
  totals: StageTotal[];
  phases?: { name: string; stages: number[] }[];
}) {
  const router = useRouter();
  const [moves, setMoves] = useState<Moves>({});
  const [seen, setSeen] = useState(saved);
  // the older cards "Show more" brought, and the column whose next cards are on their way
  const [older, setOlder] = useState<BoardCard[]>([]);
  const [loading, setLoading] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const dragging = useRef<number | null>(null);
  const refocus = useRef<number | null>(null);

  // New data from the server has caught up with the moves it answered: an older card it answered stays where it moved to (the server's new
  // cards are each column's newest only), one now among them is drawn from them, and the previous newest stay loaded beside the older ones
  // (fix round 1, Minor 4: no card is skipped between them).
  if (seen !== saved) {
    setSeen(saved);
    setMoves(stillPending(moves));
    setOlder(olderAfterRefresh(seen, older, saved, moves));
  }
  const newest = new Set(saved.map((card) => card.id));
  const loaded = [...saved, ...older.filter((card) => !newest.has(card.id))];
  const cards = withMoves(loaded, moves);
  // The server's counts, with the board's moves laid over them, so the column headers follow a move at once.
  const totals = boardTotals(stages, counted, loaded, moves);

  async function showMore(stageId: number) {
    const last = Math.min(...loaded.filter((card) => card.stage_id === stageId).map((card) => card.id));
    if (!Number.isFinite(last) || loading !== null) return;
    setLoading(stageId);
    setError(null);
    try {
      const result = await moreDealCards(clientId, pipelineId, stageId, last);
      if (result.ok) setOlder((current) => [...current, ...result.data.filter((card) => !current.some((c) => c.id === card.id))]);
      else setError(result.error);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setLoading(null);
    }
  }

  // A card that moves to another column is drawn again there, and its controls are off while the move is on its way.
  // Once it is answered, focus goes back to the card's ⋮ in its new column.
  useEffect(() => {
    const id = refocus.current;
    if (id === null || moves[id]?.pending) return;
    document.getElementById(`move-${id}`)?.focus();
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

  // One stage's column: its name (h3 under a phase, else h2), count and value, its cards and Show more; the whole column takes a drop.
  const at = new Map(stages.map((stage, index) => [stage.id, index]));
  const column = (stage: BoardStage, index: number, level: 2 | 3) => {
    const inStage = cards.filter((card) => card.stage_id === stage.id).sort((a, b) => b.id - a.id);
    const total = totals[index]!; // stageTotals returns the stages in the order given
    const kind = KIND[stage.kind] ?? KIND.open!;
    const Heading = level === 2 ? "h2" : "h3";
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
            <Heading id={`column-${stage.id}`} className="flex items-start gap-1.5 text-[0.84375rem] leading-5 font-semibold">
              {kind.Icon && <kind.Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${kind.tone}`} />}
              {stage.name}
            </Heading>
            <span className="shrink-0 rounded-full border bg-card px-2 text-xs leading-5 font-medium tabular-nums">
              {formatCount(total.deals)}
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
          <p className="meta">No deals</p>
        )}
        {inStage.length > 0 && inStage.length < total.deals && (
          <Button type="button" variant="outline" size="sm" disabled={loading !== null} onClick={() => void showMore(stage.id)}>
            {loading === stage.id ? "Loading…" : "Show more"}
            <span className="sr-only">{` of ${stage.name}`}</span>
          </Button>
        )}
      </section>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="sr-only">{announcement}</p>
      <FormError id="board-error" message={error} />
      {/* relative: the hidden labels inside are positioned against this box, so they scroll with it and never widen the page */}
      <div className={`relative flex overflow-x-auto pb-2 ${phases ? "gap-6" : "gap-3"}`}>
        {phases
          ? phases.map((group, g) => (
              <div key={g} role="group" aria-labelledby={`phase-${g}`} className="flex shrink-0 flex-col gap-2.5">
                {/* the name stays in view while the board scrolls across its group (fix round 1, EN860 M4) */}
                <h2 id={`phase-${g}`} className="border-b-2 border-border pb-1.5 text-sm font-semibold">
                  <span className="sticky left-0 flex w-fit items-baseline gap-2">
                    {group.name}{" "}
                    <span className="meta font-normal tabular-nums">{plural(group.stages.reduce((n, id) => n + (totals[at.get(id)!]?.deals ?? 0), 0), "deal")}</span>
                  </span>
                </h2>
                <div className="flex flex-1 gap-3">{group.stages.map((id) => column(stages[at.get(id)!]!, at.get(id)!, 3))}</div>
              </div>
            ))
          : stages.map((stage, index) => column(stage, index, 2))}
      </div>
    </div>
  );
}
