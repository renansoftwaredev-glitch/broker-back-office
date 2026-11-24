import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { canManageBilling, getClient, getMemberRoles, getOwnAccount, parseId } from "@/lib/data/load";
import { settingsFor } from "@/lib/nav";

export const metadata = { title: "Settings" };

const slug = (words: string) => words.toLowerCase().replace(/[^a-z0-9]+/g, "-");

// The Settings home (Task 96f, direction §3.5): every settings page this member may open on this client, grouped by job, each with one
// sentence on what is there. Every old settings address still opens its page.
export default async function SettingsHomePage({ params }: PageProps<"/clients/[clientId]/settings">) {
  const clientId = parseId((await params).clientId);
  const [roles, client] = await Promise.all([getMemberRoles(), getClient(clientId)]);
  // Ruling EN970 (F2-P): a funding client of Trifecta's own agency has the AI pages (read for funding only)
  const ownAgency = client.pack_key === "funding" && (await getOwnAgencyClient(clientId));
  const groups = settingsFor({ admin: canManageBilling(roles, client.agency_id), packKey: client.pack_key, own: await getOwnAccount(clientId, client.pack_key), ownAgency });
  return (
    <div className="grid gap-x-6 gap-y-8 md:grid-cols-2 xl:grid-cols-3">
      {groups.map((group) => (
        <section key={group.label} aria-labelledby={`settings-${slug(group.label)}`} className="flex flex-col gap-2">
          <h2 id={`settings-${slug(group.label)}`} className="section-title">{group.label}</h2>
          <ul className="card flex flex-col overflow-hidden">
            {group.pages.map((page) => (
              <li key={page.slug} className="border-t first:border-t-0">
                <Link
                  href={`/clients/${clientId}/settings/${page.slug}`}
                  className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent focus-visible:outline-offset-[-3px]"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium">{page.label}</span>
                    <span className="text-sm text-muted-foreground">{page.does}</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
