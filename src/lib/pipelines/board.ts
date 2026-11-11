// What the pipeline board knows about a deal. Kept free of server-only imports: the board is a client component.
export type BoardStage = { id: number; name: string; kind: string };
export type BoardCard = {
  id: number;
  name: string;
  /** The value, already formatted ("$4,500.00"). */
  value: string;
  /** The same value in cents, for the stage totals. */
  value_cents: number;
  status: string;
  stage_id: number;
  /** The contact's name, if the deal has one. */
  contact: string | null;
  /** The deal's owner (Task 86): their email, and the initials the card shows. */
  owner: { email: string; initials: string } | null;
  /** Whole days since it entered its stage (Task 98-2d); a move on the board starts it again at 0. */
  days: number;
};

// Up to two initials from the words of an email's name ("jane.doe@…" is JD), by code points; "?" when there is none.
export const ownerInitials = (email: string): string =>
  email
    .split("@")[0]!
    .split(/[._+-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]!.toUpperCase())
    .join("") || "?";

// The deal in its new stage. Its status follows the stage kind, the way public.move_opportunity sets it.
export const moveCard = (card: BoardCard, stage: BoardStage): BoardCard => ({ ...card, stage_id: stage.id, status: stage.kind, days: 0 });

// Moves the board shows before the server data catches up, by deal id. `pending`: the request is still on its way.
export type Moves = Record<number, { stage: BoardStage; pending: boolean }>;

// The server's cards with the board's own moves laid over them.
export const withMoves = (cards: BoardCard[], moves: Moves): BoardCard[] =>
  cards.map((card) => (moves[card.id] ? moveCard(card, moves[card.id]!.stage) : card));

// New server data has arrived: moves that were answered are in it now, so only the ones still on their way stay.
export const stillPending = (moves: Moves): Moves => Object.fromEntries(Object.entries(moves).filter(([, move]) => move.pending));

// A move that failed is dropped, so the card shows what the server has again.
export const without = (moves: Moves, id: number): Moves => Object.fromEntries(Object.entries(moves).filter(([key]) => Number(key) !== id));

// Per-stage deal counts and values. Every stage appears, in the order given, zeros included; a deal in a stage that is not listed is left out.
export type StageTotal = { stage_id: number; deals: number; value_cents: number };
// Of the cards given (Home's summary, src/lib/dashboard/summary.ts).
export function stageTotals(stages: BoardStage[], cards: Pick<BoardCard, "stage_id" | "value_cents">[]): StageTotal[] {
  const totals = new Map(stages.map((stage): [number, StageTotal] => [stage.id, { stage_id: stage.id, deals: 0, value_cents: 0 }]));
  for (const card of cards) {
    const total = totals.get(card.stage_id);
    if (total) {
      total.deals += 1;
      total.value_cents += card.value_cents;
    }
  }
  return [...totals.values()];
}

// Per-stage deal counts and values (Task QF-4, QA-2 SC1): the server's, over every deal of the pipeline (pipeline_stage_totals), with the
// board's own moves laid over them until the server's new totals arrive. Every stage appears, in the order given, zeros included; a
// card's stage that is not listed is left out.
export function boardTotals(stages: BoardStage[], server: StageTotal[], cards: Pick<BoardCard, "id" | "stage_id" | "value_cents">[], moves: Moves): StageTotal[] {
  const totals = new Map(stages.map((stage): [number, StageTotal] => [stage.id, { stage_id: stage.id, deals: 0, value_cents: 0 }]));
  for (const total of server) {
    const shown = totals.get(total.stage_id);
    if (shown) Object.assign(shown, { deals: total.deals, value_cents: total.value_cents });
  }
  for (const card of cards) {
    const move = moves[card.id];
    if (!move || move.stage.id === card.stage_id) continue;
    const from = totals.get(card.stage_id);
    const to = totals.get(move.stage.id);
    if (from) Object.assign(from, { deals: from.deals - 1, value_cents: from.value_cents - card.value_cents });
    if (to) Object.assign(to, { deals: to.deals + 1, value_cents: to.value_cents + card.value_cents });
  }
  return [...totals.values()];
}
