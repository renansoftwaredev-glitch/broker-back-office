// F1-3a fix round 1 stub (failing first): replaced by the server-only scan.
import "server-only";
export const SCAN_DEADLINE_MS = 0;
export async function checkPdf(_bytes: Uint8Array, _opts: { deadlineMs?: number } = {}): Promise<never> {
  throw new Error("not built");
}
