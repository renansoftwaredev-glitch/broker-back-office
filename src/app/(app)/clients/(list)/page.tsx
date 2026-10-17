import { Plus } from "lucide-react";
import Link from "next/link";
import { ClientList } from "@/components/client-list";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import type { DeletedClient } from "@/lib/clients/trash";
import { canManageBilling, getClients, getDeletedClients, getMemberRoles, getPackNames, param, rows } from "@/lib/data/load";
import { formatCount } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";
import { INTROS } from "@/lib/page-intros";
import { zoneWords } from "@/lib/time";

export const metadata = { title: "Clients" };

// Every client the user reaches. Owners and admins create clients; staff see only the clients assigned to them (spec §8.1).
// Ruling EN100: owners delete a client of their agency from its row, and see a Deleted view (?status=deleted) with Restore. Admins and
// staff see neither; the address alone shows them the list.
// Task 98-4b: each pack by its name and each time zone in words ("Chicago (Central)"); the two views as tabs with counts, as Workflows draws
// them; Delete client in the row's ⋮.
export default async function ClientsPage({ searchParams }: PageProps<"/clients">) {
  const [result, roles, asked, packs] = await Promise.all([getClients(), getMemberRoles(), searchParams, getPackNames()]);
  const clients = rows(result, "load the clients");
  const admin = canManageBilling(roles);
  const owned = new Set(roles.filter((member) => member.role === "owner").map((member) => member.agency_id));
  const deletedView = owned.size > 0 && param(asked.status) === "deleted";
  // The generated type calls every column non-null; pack and kept_reason are null where they do not apply (DeletedClient). Owners only:
  // the Deleted tab's count, and the view itself.
  const deleted = owned.size > 0 ? (rows(await getDeletedClients(), "load the deleted clients") as DeletedClient[]) : [];
  // the pack's name: newest version first, so the first name seen for a key is the current one (as the sidebar and HQ read it)
  const names = new Map<string, string>();
  for (const pack of rows(packs, "load the pack names")) if (!names.has(pack.key)) names.set(pack.key, pack.name);
  const packName = (key: string | null) => (key ? (names.get(key) ?? key) : "None");
  // the signed documents of each client, for the delete question (engine Task 84b): owners only, who are the ones asked; one count per
  // client from SQL (fix round 1, M1), never a capped row read
  const signed = new Map<number, number>();
  if (owned.size > 0 && !deletedView) {
    const supabase = await createServerSupabase();
    for (const r of rows(await supabase.rpc("signed_document_counts"), "load the signed documents")) signed.set(r.client_id, Number(r.signed));
  }
  const views: { href: string; words: string; count: number; current: boolean }[] = [
    { href: "/clients", words: "All", count: clients.length, current: !deletedView },
    { href: "/clients?status=deleted", words: "Deleted", count: deleted.length, current: deletedView },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Clients"
        intro={INTROS.clients}
        actions={
          admin && (
            <Link
              href="/clients/new"
              data-pinned-bar
              className={`${buttonVariants()} max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md`}
            >
              <Plus aria-hidden="true" />
              New client
            </Link>
          )
        }
      />
      {owned.size > 0 && (
        <nav aria-label="Client views" className="max-w-full min-w-0 overflow-x-auto">
          <ul className="flex gap-5 border-b">
            {views.map(({ href, words, count, current }) => (
              <li key={words} className="shrink-0">
                <Link href={href} aria-current={current ? "page" : undefined} className="tab-link -mb-px gap-1.5 text-sm font-medium whitespace-nowrap">
                  {words}{" "}
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">{formatCount(count)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <ClientList
        view={deletedView ? "deleted" : "all"}
        admin={admin}
        clients={clients.map((client) => ({
          id: client.id,
          name: client.name,
          timezone: zoneWords(client.timezone),
          pack: packName(client.pack_key),
          status: client.status,
          deletable: owned.has(client.agency_id),
          signed: signed.get(client.id) ?? 0,
        }))}
        deleted={deleted.map((row) => ({ ...row, pack: row.pack && packName(row.pack) }))}
      />
    </div>
  );
}
