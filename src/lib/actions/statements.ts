"use server";

// The bank-statement reader's actions (Task F1-3b; funding spec §16.1, §16.4; F1-6b draws the buttons). Each runs with the signed-in member's
// own session: the definers check the client, the vault grant, a fresh MFA where a file is read, and the lender hub, and log and audit.
//  * Read statements: every stored bank statement of the deal with no read waiting or done (or the ones chosen); a fresh code first when the
//    sign-in code is older than 5 minutes (stepUp, as opening a vault file).
//  * Read again: the file asked for first; only when the answer is "already read" is the earlier read discarded (its summaries gone) and
//    the file asked for again (M10). Any other refusal (a stale code, FN005, FN007, PL001) leaves the earlier read as it was (fix round 1,
//    EN716 I1: the definer answers "already read" last). Discard alone.
//  * Confirm or Correct one of the six numbers: the browser sends only the value, the note and when the page loaded the numbers; the
//    proposal is worked out again here (proposeFigures over the deal's saved periods), so the audited proposal and the corrected flag never
//    come from the browser (m6).
import { z } from "zod";
import { dealPeriods } from "@/lib/funding/statement-server";
import { type FigureKey, proposeFigures } from "@/lib/funding/statements";
import { attempt, begin, dbFailure, fail, recordId, type Supabase } from "./common";
import type { ActionResult } from "./result";

const VAULT_ONLY = "Only owners, admins and staff with the vault grant can do this.";
// the definers' 22023 refusals said as they are; any other 22023 gets general words
const ALREADY_READ = "This statement is already read or waiting to be read. Use Read again.";
const REFUSALS = [ALREADY_READ, "That number is out of range."];
const FIGURE_KEYS = ["avg_monthly_deposits", "lowest_monthly_deposits", "avg_daily_balance", "nsfs_90d", "negative_days_90d", "positions"] as const satisfies readonly FigureKey[];

type Requested = { queued: number } | { stepUp: true };

function refusal(error: { code?: string; message?: string }, what: string) {
  if (error.code === "CR007") return fail(VAULT_ONLY);
  if (error.code === "22023" && REFUSALS.includes(error.message ?? "")) return fail(error.message!);
  return dbFailure(error, what);
}

// `again`: Read again's earlier read, discarded only when the answer is "already read", then the file asked for once more
async function request(supabase: Supabase, opportunityId: number, documentIds: number[], again?: number): Promise<ActionResult<Requested>> {
  const { data, error } = await supabase.rpc("statement_read_request", { p_opportunity_id: opportunityId, p_document_ids: documentIds });
  if (error && again !== undefined && error.code === "22023" && error.message === ALREADY_READ) {
    await discard(supabase, again);
    return request(supabase, opportunityId, documentIds);
  }
  if (error) throw refusal(error, "read the statements");
  const answer = data as { ok: boolean; code?: string; read_ids?: number[] };
  if (!answer.ok) {
    if (answer.code === "STEP_UP") return { ok: true, data: { stepUp: true } };
    throw fail(VAULT_ONLY);
  }
  return { ok: true, data: { queued: answer.read_ids?.length ?? 0 } };
}

const readSchema = z.object({ opportunity_id: recordId("Choose a deal"), document_ids: z.array(recordId("Choose a statement")).min(1).max(60).optional() });

export async function readStatements(input: { opportunity_id: number; document_ids?: number[] }): Promise<ActionResult<Requested>> {
  return attempt(async () => {
    const { data, supabase } = await begin(readSchema, input);
    let ids = data.document_ids;
    if (!ids) {
      const [docs, live] = await Promise.all([
        supabase.from("vault_documents").select("id").eq("opportunity_id", data.opportunity_id).eq("class", "bank_statement").eq("status", "stored"),
        supabase.from("statement_reads").select("vault_document_id").eq("opportunity_id", data.opportunity_id).in("status", ["queued", "reading", "read"]),
      ]);
      if (docs.error) throw dbFailure(docs.error, "read the deal's statements");
      if (live.error) throw dbFailure(live.error, "read the deal's statements");
      const read = new Set((live.data ?? []).map((r) => r.vault_document_id));
      ids = (docs.data ?? []).map((d) => d.id).filter((id) => !read.has(id));
      if (ids.length === 0) throw fail("Every statement on this deal is read or waiting to be read.");
    }
    return request(supabase, data.opportunity_id, ids);
  });
}

const readIdSchema = z.object({ read_id: recordId("Choose a statement read") });

async function discard(supabase: Supabase, readId: number) {
  const { error } = await supabase.rpc("statement_read_discard", { p_read_id: readId });
  if (error) throw refusal(error, "discard the statement read");
}

export async function readStatementAgain(input: { read_id: number }): Promise<ActionResult<Requested>> {
  return attempt(async () => {
    const { data, supabase } = await begin(readIdSchema, input);
    const { data: read, error } = await supabase.from("statement_reads").select("opportunity_id, vault_document_id").eq("id", data.read_id).maybeSingle();
    if (error) throw dbFailure(error, "read the statement read");
    if (!read) throw fail(VAULT_ONLY); // a read is visible only with the vault grant (G1)
    return request(supabase, read.opportunity_id, [read.vault_document_id], data.read_id);
  });
}

export async function discardStatementRead(input: { read_id: number }): Promise<ActionResult<{ discarded: true }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(readIdSchema, input);
    await discard(supabase, data.read_id);
    return { ok: true, data: { discarded: true } };
  });
}

const confirmSchema = z.object({
  opportunity_id: recordId("Choose a deal"),
  key: z.enum(FIGURE_KEYS, { error: "Choose one of the six numbers" }),
  value: z.int({ error: "Enter a whole number" }).min(-100_000_000_000, "That number is out of range.").max(100_000_000_000, "That number is out of range."),
  note: z.string().max(500, "Keep the note under 500 characters"),
  seen_at: z.iso.datetime({ offset: true, error: "Load the page again" }),
});

export async function confirmStatementFigure(input: { opportunity_id: number; key: string; value: number; note: string; seen_at: string }): Promise<ActionResult<{ confirmed: true }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(confirmSchema, input);
    // the proposal, worked out again from what this member's session reads (nothing without the vault grant, G1)
    const proposed = proposeFigures(await dealPeriods(supabase, data.opportunity_id)).figures[data.key].value;
    const { error } = await supabase.rpc("statement_figure_confirm", {
      p_opportunity_id: data.opportunity_id,
      p_key: data.key,
      p_value: data.value,
      p_proposed: proposed as number,
      p_corrected: data.value !== proposed,
      p_note: data.note,
      p_seen_at: data.seen_at,
    });
    if (error) throw refusal(error, "confirm the number");
    return { ok: true, data: { confirmed: true } };
  });
}
