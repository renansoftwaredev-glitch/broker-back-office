import { Building2 } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { StatusBadge } from "@/components/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClients, getMemberRoles, rows } from "@/lib/data/load";

export const metadata = { title: "Clients" };

export default async function ClientsPage() {
  const [result, roles] = await Promise.all([getClients(), getMemberRoles()]);
  const clients = rows(result, "load the clients");
  // Staff (owner or admin of no agency) cannot create clients, and see only the clients assigned to them (spec §8.1).
  const admin = canManageBilling(roles);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Clients</h1>
        {admin && (
          <Link href="/clients/new" className={buttonVariants()}>
            New client
          </Link>
        )}
      </div>
      {clients.length === 0 ? (
        admin ? (
          <EmptyState icon={Building2} title="No clients yet">Create the first one to start adding contacts and deals.</EmptyState>
        ) : (
          <EmptyState icon={Building2} title="No clients are assigned to you yet">Ask an owner or admin.</EmptyState>
        )
      ) : (
        // A short list that scrolls inside its card when a narrow window is too small for the columns.
        <div className="card overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Clients</caption>
            <thead>
              <tr>
                {["Name", "Time zone", "Pack", "Status"].map((heading) => (
                  <th key={heading} scope="col">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr key={client.id}>
                  <th scope="row">
                    <AppLink href={`/clients/${client.id}`} className="font-medium">{client.name}</AppLink>
                  </th>
                  <td>{client.timezone}</td>
                  <td>{client.pack_key ? `${client.pack_key} v${client.pack_version}` : "None"}</td>
                  <td><StatusBadge status={client.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
