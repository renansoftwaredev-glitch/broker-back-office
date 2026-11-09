// F1-6b: stub for the failing-first commit.
const todo = (): never => {
  throw new Error("not built yet");
};
export type ReadRow = { id: number; vault_document_id: number; status: string; error_code: string | null; requested_at: string; read_at: string | null; discarded_at: string | null; page_count: number | null };
export type ConfirmRow = { key: string; value: number; corrected: boolean; note: string | null; confirmed_by: string | null; confirmed_at: string };
type N = { key: string; label: string; value: string; proposed: number | null; input: string; source: string | null; detail: string[]; state: { kind: string; words?: string } };
export const seenAt = (..._: unknown[]): string | null => todo();
export const review = (..._: unknown[]): { cards: { title: string; numbers: N[] }[]; toCheck: number; confirmed: number; status: string; sentence: string; figure: { value: string; words: string } | null } => todo();
export const reviewFlags = (..._: unknown[]): unknown[] => todo();
export const statementFiles = (..._: unknown[]): { name: string; state: string; line: string; readId: number | null }[] => todo();
export const readFailure = (..._: unknown[]): string => todo();
