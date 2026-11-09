// F1-6b: stub for the failing-first commit.
const todo = (): never => {
  throw new Error("not built yet");
};
export type CardFigures = Record<string, unknown>;
type Row = { label: string; value: string; asStated: string | null };
export const offerCardRows = (..._: unknown[]): { rows: Row[]; notStated: string[] } => todo();
export const feeTerms = (..._: unknown[]): unknown => todo();
export const feeRow = (..._: unknown[]): Row => todo();
export const commissionRow = (..._: unknown[]): Row => todo();
export const comparisonLine = (..._: unknown[]): string | null => todo();
