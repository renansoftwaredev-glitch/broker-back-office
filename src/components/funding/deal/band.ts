// F1-6b: stub for the failing-first commit.
const todo = (): never => {
  throw new Error("not built yet");
};
export type BandRequest = { itemKey: string | null; stipId: number | null; status: string; createdAt: string; receivedAt: string | null };
export type AppRequest = { id: number; status: string; signed_at: string | null; sent_by: string | null; contact_id: number | null; signing_signers: { contact_id: number | null; status: string }[] };
export const missingBand = (..._: unknown[]): { heading: string; cards: { id: string; title: string; line: string; ask: unknown }[] } | null => todo();
export const waitingApprovals = (..._: unknown[]): { id: number; label: string; line: string }[] => todo();
export const applicationSignedAt = (..._: unknown[]): string | null => todo();
export const leftLive = (..._: unknown[]): AppRequest[] => todo();
