import Link from "next/link";
import { AppLink } from "@/components/app-link";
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
        <h1 className="text-2xl font-semibold">Clients</h1>
        <Link href="/clients/new" className={buttonVariants()}>
          New client
        </Link>
      </div>
      {clients.length === 0 ? (
        <p>No clients yet. Create the first one.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Clients</caption>
            <thead>
              <tr>
                {["Name", "Time zone", "Pack", "Status"].map((heading) => (
                  <th key={heading} scope="col" className="border-b px-2 py-2 text-left font-medium">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr key={client.id}>
                  <th scope="row" className="border-b px-2 py-2 text-left font-normal">
                    <AppLink href={`/clients/${client.id}/contacts`}>{client.name}</AppLink>
                  </th>
                  <td className="border-b px-2 py-2">{client.timezone}</td>
                  <td className="border-b px-2 py-2">{client.pack_key ? `${client.pack_key} v${client.pack_version}` : "None"}</td>
                  <td className="border-b px-2 py-2">{client.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
