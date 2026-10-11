import { WorkflowList } from "@/components/workflow-list";
import { loadWorkflows } from "@/lib/automation/load";
import { problemLines, type ProblemRow } from "@/lib/automation/problems";
import { getClientPowers, parseId, row, rows as resultRows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Workflows" };

// The client's workflows (engine Task 13). Owners and admins switch them on and off; every member who reaches the client builds them.
// While the client's workflows are paused (Settings → Connections, Task 15), a banner says so and why. Another names every reason Agency
// HQ flags "Workflow failing" for this client, with where to act (EN61).
export default async function WorkflowsPage({ params }: PageProps<"/clients/[clientId]/workflows">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [rows, powers, settings, problems] = await Promise.all([
    loadWorkflows(clientId),
    getClientPowers(clientId),
    supabase.from("messaging_settings").select("paused_reason").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("workflow_problems", { p_client_id: clientId }),
  ]);
  // The generated type marks every column non-null; workflow_id and provider are null where they do not apply (ProblemRow).
  const problemRows = resultRows(problems, "load the workflow problems") as ProblemRow[];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className="page-title">Workflows</h1>
      <WorkflowList
        clientId={clientId}
        rows={rows}
        canManage={powers.admin}
        pausedReason={row(settings, "load the sending settings")?.paused_reason ?? null}
        problems={problemLines(problemRows, rows, clientId)}
      />
    </div>
  );
}
