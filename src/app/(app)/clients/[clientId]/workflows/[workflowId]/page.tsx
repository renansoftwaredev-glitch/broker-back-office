import { WorkflowBuilder } from "@/components/workflow-builder";
import { loadWorkflow } from "@/lib/automation/load";
import { parseId } from "@/lib/data/load";

export const metadata = { title: "Workflow" };

// One workflow's builder (engine Task 13). A workflow of another client, in the trash, or that does not exist is a 404. `?added=1`: it was just
// added from a ready-made workflow (Task 95c), and the page says it is a draft. `?start=1`: it was just made from what starts it (Task 95d),
// so the step picker opens on its "+" (Task 95i). `?test=1`: the run log's "Test with a contact" (Task 95m) opens the test.
export default async function WorkflowPage({ params, searchParams }: PageProps<"/clients/[clientId]/workflows/[workflowId]">) {
  const { clientId, workflowId } = await params;
  const id = parseId(clientId);
  const query = await searchParams;
  return <WorkflowBuilder clientId={id} data={await loadWorkflow(id, parseId(workflowId))} added={query.added === "1"} started={query.start === "1"} testing={query.test === "1"} />;
}
