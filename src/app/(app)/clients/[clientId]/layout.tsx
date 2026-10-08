import { AppLink } from "@/components/app-link";
import { ClientSections } from "@/components/client-sections";
import { getClient, parseId } from "@/lib/data/load";

export default async function ClientLayout({ children, params }: LayoutProps<"/clients/[clientId]">) {
  const client = await getClient(parseId((await params).clientId));
  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm">
        <AppLink href="/clients">Clients</AppLink>
        <span aria-hidden="true">/</span>
        <AppLink href={`/clients/${client.id}/contacts`}>{client.name}</AppLink>
        <span className="text-muted-foreground">
          {client.timezone}
          {client.pack_key ? `, ${client.pack_key} pack` : ""}
        </span>
      </nav>
      <ClientSections clientId={client.id} />
      {children}
    </div>
  );
}
