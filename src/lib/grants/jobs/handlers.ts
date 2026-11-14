import "server-only";
// The grant job handlers by kind, which POST /api/grants/worker hands to runGrantWorker. Each later task adds its kind's handler here; a
// claimed job whose kind has none is failed with no_handler.
import { extractDocument } from "./extract-document";
import type { GrantJobHandler, GrantJobKind } from "./queue";

export const grantJobHandlers: Partial<Record<GrantJobKind, GrantJobHandler>> = {
  extract_document: extractDocument, // Task 7: a linked document's facts
};
