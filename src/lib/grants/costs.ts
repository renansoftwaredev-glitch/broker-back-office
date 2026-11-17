// Grant intelligence Task 24 (spec §4.5, §11): this month's AI runs and their cost per grant customer (workspace), for the Sources page.
// The month is the calendar month in UTC, as the AI use meter (ai_usage) counts it. Costs are microcents (millionths of a cent).
import type { Supabase } from "@/lib/actions/common";
import { allRows } from "@/lib/data/load";
import { formatMoney } from "@/lib/money";

export type WorkspaceCost = { workspaceId: number; runs: number; microcents: number };

export const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Runs and cost per workspace, the costliest first (then the most runs, then the lowest id). Pure. */
export function costByWorkspace(runs: readonly { workspace_id: number; cost_microcents: number }[]): WorkspaceCost[] {
  const by = new Map<number, WorkspaceCost>();
  for (const r of runs) {
    const w = by.get(r.workspace_id) ?? { workspaceId: r.workspace_id, runs: 0, microcents: 0 };
    w.runs += 1;
    w.microcents += Number(r.cost_microcents);
    by.set(r.workspace_id, w);
  }
  return [...by.values()].sort((a, b) => b.microcents - a.microcents || b.runs - a.runs || a.workspaceId - b.workspaceId);
}

/** "$12.34"; a cost above nothing but under a cent is "Under $0.01", never $0.00. */
export const costWords = (microcents: number): string => (microcents > 0 && microcents < 1_000_000 ? "Under $0.01" : formatMoney(microcents / 1_000_000));

/** This month's runs of the client's workspaces, through row-level security (owners and admins read every workspace's). */
export async function loadMonthCosts(supabase: Supabase, clientId: number, now = new Date()): Promise<WorkspaceCost[]> {
  const since = monthStart(now).toISOString();
  const runs = await allRows(
    (from, to) => supabase.from("grant_ai_runs").select("workspace_id, cost_microcents").eq("client_id", clientId).gte("created_at", since).order("id").range(from, to),
    "load this month's AI runs",
  );
  return costByWorkspace(runs);
}

// Phase 4 (writer spec §5.5, §7.4): a month's writer runs and their cost per workflow, beside the per-workspace view above.
export type WritingWorkflow = "plan" | "section_write" | "section_edit" | "budget" | "review";
export type WorkflowCost = { workflow: WritingWorkflow; costMicrocents: number; runs: number };

/** Runs and cost per workflow, the costliest first (then the most runs, then by name). Pure. */
export function costByWorkflow(runs: readonly { workflow: string; cost_microcents: number }[]): WorkflowCost[] {
  const by = new Map<string, WorkflowCost>();
  for (const r of runs) {
    const w = by.get(r.workflow) ?? { workflow: r.workflow as WritingWorkflow, costMicrocents: 0, runs: 0 }; // the table's check holds the list
    w.runs += 1;
    w.costMicrocents += Number(r.cost_microcents);
    by.set(r.workflow, w);
  }
  return [...by.values()].sort((a, b) => b.costMicrocents - a.costMicrocents || b.runs - a.runs || a.workflow.localeCompare(b.workflow));
}

/** The client's writer runs in the UTC calendar month holding `month`, through row-level security (owners and admins only). */
export async function loadWritingCosts(db: Supabase, clientId: number, month: Date): Promise<WorkflowCost[]> {
  const since = monthStart(month);
  const until = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + 1, 1));
  const runs = await allRows(
    (from, to) =>
      db.from("grant_writing_runs").select("workflow, cost_microcents").eq("client_id", clientId)
        .gte("created_at", since.toISOString()).lt("created_at", until.toISOString()).order("id").range(from, to),
    "load this month's writing runs",
  );
  return costByWorkflow(runs);
}
