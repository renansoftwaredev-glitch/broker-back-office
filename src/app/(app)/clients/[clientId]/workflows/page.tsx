import { WorkflowList } from "@/components/workflow-list";
import { loadWorkflows } from "@/lib/automation/load";
import { getClientPowers, parseId, row } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Workflows" };

// The client's workflows (engine Task 13). Owners and admins switch them on and off; every member who reaches the client builds them.
// While the client's workflows are paused (Settings → Connections, Task 15), a banner says so and why.
export default async function WorkflowsPage({ params }: PageProps<"/clients/[clientId]/workflows">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [rows, powers, settings] = await Promise.all([
    loadWorkflows(clientId),
    getClientPowers(clientId),
    supabase.from("messaging_settings").select("paused_reason").eq("client_id", clientId).maybeSingle(),
  ]);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className="page-title">Workflows</h1>
      <WorkflowList clientId={clientId} rows={rows} canManage={powers.admin} pausedReason={row(settings, "load the sending settings")?.paused_reason ?? null} />
    </div>
  );
}
