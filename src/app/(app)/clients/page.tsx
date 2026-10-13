import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { ClientList } from "@/components/client-list";
import { buttonVariants } from "@/components/ui/button";
import type { DeletedClient } from "@/lib/clients/trash";
import { canManageBilling, getClients, getDeletedClients, getMemberRoles, param, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Clients" };

// Every client the user reaches. Owners and admins create clients; staff see only the clients assigned to them (spec §8.1).
// Ruling EN100: owners delete a client of their agency from its row, and see a Deleted view (?status=deleted) with Restore. Admins and
// staff see neither; the address alone shows them the list.
export default async function ClientsPage({ searchParams }: PageProps<"/clients">) {
  const [result, roles, asked] = await Promise.all([getClients(), getMemberRoles(), searchParams]);
  const clients = rows(result, "load the clients");
  const admin = canManageBilling(roles);
  const owned = new Set(roles.filter((member) => member.role === "owner").map((member) => member.agency_id));
  const deletedView = owned.size > 0 && param(asked.status) === "deleted";
  // The generated type calls every column non-null; pack and kept_reason are null where they do not apply (DeletedClient).
  const deleted = deletedView ? (rows(await getDeletedClients(), "load the deleted clients") as DeletedClient[]) : [];
  // the signed documents of each client, for the delete question (engine Task 84b): owners only, who are the ones asked.
  // ponytail: one row per signed document, counted here; a count per client in SQL once an agency holds thousands
  const signed = new Map<number, number>();
  if (owned.size > 0 && !deletedView) {
    const supabase = await createServerSupabase();
    for (const r of rows(await supabase.from("signing_requests").select("client_id").eq("status", "signed"), "load the signed documents")) signed.set(r.client_id, (signed.get(r.client_id) ?? 0) + 1);
  }
  const views: [string, string, boolean][] = [
    ["/clients", "All", !deletedView],
    ["/clients?status=deleted", "Deleted", deletedView],
  ];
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
      {owned.size > 0 && (
        <nav aria-label="Client views" className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {views.map(([href, words, current]) => (
            <AppLink key={words} href={href} aria-current={current ? "page" : undefined} className={current ? "font-semibold no-underline" : ""}>
              {words}
            </AppLink>
          ))}
        </nav>
      )}
      <ClientList
        view={deletedView ? "deleted" : "all"}
        admin={admin}
        clients={clients.map((client) => ({
          id: client.id,
          name: client.name,
          timezone: client.timezone,
          pack: client.pack_key ? `${client.pack_key} v${client.pack_version}` : "None",
          status: client.status,
          deletable: owned.has(client.agency_id),
          signed: signed.get(client.id) ?? 0,
        }))}
        deleted={deleted}
      />
    </div>
  );
}
