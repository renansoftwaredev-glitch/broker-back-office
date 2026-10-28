// Task R6b-2 (H17; lead engine spec rev 8 "Sequences", "Win-back audiences"; EN428 C17): starts a client's win-back. The "Win-back, 2
// emails" template (packs/shared/workflows.json, the same text the packs table holds) is copied into a workflow of its own, published and on,
// and started for the filter's contacts that can be emailed for marketing (the database checks each: an address, email marketing consent, no Do not
// disturb for email, no bounce), as one bulk start. Win-back is not prospecting: the client's own provider sends, under the marketing rules
// (EN428 C15: no OB_WORDS_FL). Through the scopedDb of the client, after the caller checked the person (src/lib/actions/winback.ts).
import "server-only";
import shared from "../../../packs/shared/workflows.json" with { type: "json" };
import type { Json } from "@/lib/database.types";
import type { SegmentFilter } from "@/lib/segments/schema";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { parseDefinition } from "./definition";
import { DbError } from "./errors";
import { connectionProviders, neededConnectors } from "./needs";

const TEMPLATES = { winback_2: shared.winback_2 } as const;
export type WinbackTemplate = keyof typeof TEMPLATES;
/** A start, or (`running`) the start of the same template that still runs, with the day it started. */
export type WinbackStarted = { workflowId: number; enrolled: number; running: false } | { workflowId: number; enrolled: number; running: true; startedAt: string | null };

/** Copies the template into the client's new workflow and enrols the emailable contacts the filter matches; the workflow and how many. */
export async function startWinback(
  db: ScopedDb,
  clientId: number,
  filter: SegmentFilter,
  templateKey: WinbackTemplate,
  startedBy: string | null = null,
): Promise<WinbackStarted> {
  const template = TEMPLATES[templateKey];
  const parsed = parseDefinition(template.definition, "strict");
  if (!parsed.ok) throw new Error(`the ${templateKey} template does not read`);
  // the version's connections, as a publish names them (the client's email sender)
  const { data: settings, error } = await db.select("messaging_settings", "email_provider, sms_provider").maybeSingle();
  if (error) throw new DbError(`read client ${clientId}'s sending settings`, error.code);
  const sending = settings as { email_provider: string | null; sms_provider: string | null } | null;
  const needs = connectionProviders(neededConnectors(parsed.def), { email_provider: sending?.email_provider ?? null, sms_provider: sending?.sms_provider ?? null, payment_provider: null });
  // fix round 1 (review M5): the start is keyed by the template, so a double submit or a retried request while it runs answers the same
  const { data, error: startError } = await db.rpc("winback_start", {
    p_template_key: templateKey,
    p_name: template.name,
    p_definition: parsed.def as unknown as Json,
    p_needs: needs,
    p_filter: filter as unknown as Json,
    p_started_by: startedBy as string,
  });
  if (startError || !data) throw new DbError("start the win-back", startError?.code);
  const started = data as { workflow_id: number; enrolled: number; running?: boolean; started_at?: string };
  // R6b-4 fix round 1 (EN467, B2): a start of the same template still running answers that start, never a new one
  return started.running
    ? { workflowId: started.workflow_id, enrolled: started.enrolled, running: true, startedAt: started.started_at ?? null }
    : { workflowId: started.workflow_id, enrolled: started.enrolled, running: false };
}
