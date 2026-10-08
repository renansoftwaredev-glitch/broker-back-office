import { ClientBreadcrumb } from "@/components/client-sections";
import { getClient, parseId } from "@/lib/data/load";

// The client's pages are reached from the sidebar; the layout only shows where the page sits.
export default async function ClientLayout({ children, params }: LayoutProps<"/clients/[clientId]">) {
  const client = await getClient(parseId((await params).clientId));
  return (
    <div className="flex flex-col gap-6">
      <ClientBreadcrumb clientId={client.id} name={client.name} />
      {children}
    </div>
  );
}
