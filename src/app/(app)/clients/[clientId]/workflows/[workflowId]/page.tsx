import { WorkflowBuilder } from "@/components/workflow-builder";
import { loadWorkflow } from "@/lib/automation/load";
import { parseId } from "@/lib/data/load";

export const metadata = { title: "Workflow" };

// One workflow's builder (engine Task 13). A workflow of another client, in the trash, or that does not exist is a 404. `?added=1`: it was just
// added from a ready-made workflow (Task 95c), and the page says it is a draft.
export default async function WorkflowPage({ params, searchParams }: PageProps<"/clients/[clientId]/workflows/[workflowId]">) {
  const { clientId, workflowId } = await params;
  const id = parseId(clientId);
  const added = (await searchParams).added === "1";
  return <WorkflowBuilder clientId={id} data={await loadWorkflow(id, parseId(workflowId))} added={added} />;
}
