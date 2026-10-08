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
export const moveCard = (cards: BoardCard[], id: number, stage: BoardStage): BoardCard[] =>
  cards.map((card) => (card.id === id ? { ...card, stage_id: stage.id, status: stage.kind } : card));
