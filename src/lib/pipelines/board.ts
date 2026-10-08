// What the pipeline board knows about a deal. Kept free of server-only imports: the board is a client component.
export type BoardStage = { id: number; name: string; kind: string };
export type BoardCard = {
  id: number;
  name: string;
  /** The value, already formatted ("$4,500.00"). */
  value: string;
  status: string;
  stage_id: number;
  /** The contact's name, if the deal has one. */
  contact: string | null;
};

const STATUS = { open: "Open", won: "Won", lost: "Lost" } as Record<string, string>;
export const statusLabel = (status: string) => STATUS[status] ?? status;

// The deal in its new stage. Its status follows the stage kind, the way public.move_opportunity sets it.
export const moveCard = (card: BoardCard, stage: BoardStage): BoardCard => ({ ...card, stage_id: stage.id, status: stage.kind });

// Moves the board shows before the server data catches up, by deal id. `pending`: the request is still on its way.
export type Moves = Record<number, { stage: BoardStage; pending: boolean }>;

// The server's cards with the board's own moves laid over them.
export const withMoves = (cards: BoardCard[], moves: Moves): BoardCard[] =>
  cards.map((card) => (moves[card.id] ? moveCard(card, moves[card.id]!.stage) : card));

// New server data has arrived: moves that were answered are in it now, so only the ones still on their way stay.
export const stillPending = (moves: Moves): Moves => Object.fromEntries(Object.entries(moves).filter(([, move]) => move.pending));

// A move that failed is dropped, so the card shows what the server has again.
export const without = (moves: Moves, id: number): Moves => Object.fromEntries(Object.entries(moves).filter(([key]) => Number(key) !== id));
