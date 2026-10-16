import "server-only";
import { rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import { parseDefinition } from "./definition";
import { needsAttention } from "./list-filter";
import { clientFacts, type WorkflowRow } from "./load";
import { placeholderGaps, workflowNeeds } from "./needs";

type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;
type Facts = Awaited<ReturnType<typeof clientFacts>>;

/**
 * How many of a client's workflows the list's "Needs attention" view shows (Ruling EN205): the sidebar's count on Workflows and Home's
 * "Workflows needing attention". The same rule, not a copy of it: each workflow goes through list-filter's `needsAttention`, its runs from
 * workflow_run_counts and its needs from needs.ts's `workflowNeeds` on the definition the list describes (the live version, else the draft),
 * exactly as loadWorkflows builds a row. Cheaper than the list: no names, no draft of a published workflow, no versions or sending facts
 * unless a workflow that is on and has no failed runs needs them (the rule reads needs only for a workflow that is on). `facts`: the
 * client's sending facts when the caller reads them too (Home passes its read, still running, so the two start together).
 */
export async function countNeedsAttention(clientId: number, { supabase, facts }: { supabase?: Supabase; facts?: Facts | Promise<Facts> } = {}): Promise<number> {
  const db = supabase ?? (await createServerSupabase());
  const [workflowRows, countRows] = await Promise.all([
    db.from("workflows").select("id, enabled, current_version_id").eq("client_id", clientId).is("deleted_at", null),
    db.rpc("workflow_run_counts", { p_client_id: clientId }),
  ]);
  const workflows = rows(workflowRows, "load the workflows");
  const failed = new Map(rows(countRows, "load the run counts").map((c) => [c.workflow_id, c.failed]));
  // the rule reads needs only for a workflow that is on; one with failed runs counts whatever its needs
  const asked = workflows.filter((w) => w.enabled && !((failed.get(w.id) ?? 0) > 0));
  const needs = new Map<number, string[]>();
  if (asked.length > 0) {
    const versionIds = asked.flatMap((w) => (w.current_version_id === null ? [] : [w.current_version_id]));
    const draftIds = asked.flatMap((w) => (w.current_version_id === null ? [w.id] : []));
    const [known, versionRows, draftRows] = await Promise.all([
      facts ?? clientFacts(db, clientId),
      versionIds.length ? db.from("workflow_versions").select("id, definition").eq("client_id", clientId).in("id", versionIds) : null,
      draftIds.length ? db.from("workflows").select("id, draft").eq("client_id", clientId).in("id", draftIds) : null,
    ]);
    const versions = new Map((versionRows ? rows(versionRows, "load the versions") : []).map((v) => [v.id, v.definition]));
    const drafts = new Map((draftRows ? rows(draftRows, "load the drafts") : []).map((d) => [d.id, d.draft]));
    for (const w of asked) {
      const parsed = parseDefinition(w.current_version_id === null ? drafts.get(w.id) : versions.get(w.current_version_id), "draft");
      needs.set(w.id, parsed.ok ? workflowNeeds(parsed.def, { ...known.status, gaps: placeholderGaps(parsed.def, known.context) }) : []);
    }
  }
  return workflows.filter((w) =>
    needsAttention({ deleted: null, failed: failed.get(w.id) ?? 0, enabled: w.enabled, needs: needs.get(w.id) ?? [] } as Pick<WorkflowRow, "deleted" | "failed" | "enabled" | "needs"> as WorkflowRow),
  ).length;
}
