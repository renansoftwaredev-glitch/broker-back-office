import { WorkflowList } from "@/components/workflow-list";
import { loadWorkflows } from "@/lib/automation/load";
import { getClientPowers, parseId } from "@/lib/data/load";

export const metadata = { title: "Workflows" };

// The client's workflows (engine Task 13). Owners and admins switch them on and off; every member who reaches the client builds them.
export default async function WorkflowsPage({ params }: PageProps<"/clients/[clientId]/workflows">) {
  const clientId = parseId((await params).clientId);
  const [rows, powers] = await Promise.all([loadWorkflows(clientId), getClientPowers(clientId)]);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className="page-title">Workflows</h1>
      <WorkflowList clientId={clientId} rows={rows} canManage={powers.admin} />
    </div>
  );
}
