import { Building2 } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Clients" };

export default async function ClientsPage() {
  const supabase = await createServerSupabase();
  const clients = rows(
    await supabase.from("clients").select("id, name, timezone, pack_key, pack_version, status").order("name"),
    "load the clients",
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">Clients</h1>
        <Link href="/clients/new" className={buttonVariants()}>
          New client
        </Link>
      </div>
      {clients.length === 0 ? (
        <EmptyState icon={Building2} title="No clients yet">Create the first one to start adding contacts and deals.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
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
                    <AppLink href={`/clients/${client.id}/contacts`}>{client.name}</AppLink>
                  </th>
                  <td>{client.timezone}</td>
                  <td>{client.pack_key ? `${client.pack_key} v${client.pack_version}` : "None"}</td>
                  <td>{client.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
