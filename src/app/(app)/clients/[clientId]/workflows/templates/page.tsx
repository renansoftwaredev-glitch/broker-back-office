import { permanentRedirect } from "next/navigation";
import { parseId } from "@/lib/data/load";

// The template gallery (engine Task 80) became the start page (Task 95c): old links and bookmarks land there.
export default async function WorkflowTemplatesPage({ params }: PageProps<"/clients/[clientId]/workflows/templates">) {
  permanentRedirect(`/clients/${parseId((await params).clientId)}/workflows/new`);
}
