import { WorkflowBuilder } from "@/components/workflow-builder";
import { loadWorkflow } from "@/lib/automation/load";
import { parseId } from "@/lib/data/load";

export const metadata = { title: "Workflow" };

// One workflow's builder (engine Task 13). A workflow of another client, in the trash, or that does not exist is a 404.
export default async function WorkflowPage({ params }: PageProps<"/clients/[clientId]/workflows/[workflowId]">) {
  const { clientId, workflowId } = await params;
  const id = parseId(clientId);
  return <WorkflowBuilder clientId={id} data={await loadWorkflow(id, parseId(workflowId))} />;
}
