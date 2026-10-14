import { Building2 } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { HqErrors, HqHealth } from "@/components/hq-health";
import { HqNumbers, HqTable } from "@/components/hq-panels";
import { getMemberRoles } from "@/lib/data/load";
import { loadHealth } from "@/lib/hq/health";
import { loadHq } from "@/lib/hq/load";
import { filterHq, parseShow } from "@/lib/hq/summary";

export const metadata = { title: "HQ" };

const SHOWING = { attention: "clients that need attention", renewals: "renewals due", billed: "billed clients" } as const;

// The whole agency at a glance: the numbers, then one row per client with its flags. The tiles link here with ?show= (words only, no ids).
export default async function HqPage({ searchParams }: PageProps<"/hq">) {
  const [{ clients, tiles, money }, roles] = await Promise.all([loadHq(), getMemberRoles()]);
  // Health and Errors (Task 89) are for agency owners; the database shows them to nobody else
  const health = roles.some((member) => member.role === "owner") ? await loadHealth() : null;
  const requested = parseShow((await searchParams).show);
  // Staff have no billing data, so the money filters mean nothing to them: the page shows everyone and does not say it is filtered.
  const show = !money && (requested === "renewals" || requested === "billed") ? null : requested;
  const shown = filterHq(clients, show, money);
  const count = clients.length;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Agency HQ</h1>
        <p className="meta">{count.toLocaleString("en-US")} active client{count === 1 ? "" : "s"}</p>
      </div>
      <HqNumbers tiles={tiles} money={money} />
      {health && <HqHealth problems={health.problems} />}
      <section aria-labelledby="clients-heading" id="clients" className="flex flex-col gap-3">
        <div>
          <h2 id="clients-heading" className="section-title">Clients</h2>
          {/* Always on the page and empty when unfiltered, so a screen reader announces it when a tile filters the list (a region added
              together with its text is often not announced). */}
          <p role="status" className="meta">
            {show && (
              <>
                Showing {SHOWING[show]}. <AppLink href="/hq#clients">Show all clients</AppLink>
              </>
            )}
          </p>
        </div>
        {count === 0 ? (
          money ? (
            <EmptyState icon={Building2} title="No clients yet">Clients you can reach show here with their numbers and flags.</EmptyState>
          ) : (
            // Staff (owner or admin of no agency) see only assigned clients, and sign-in lands here (A22).
            <EmptyState icon={Building2} title="No clients are assigned to you yet">Ask an owner or admin.</EmptyState>
          )
        ) : shown.length === 0 ? (
          <EmptyState icon={Building2} title="No clients to show">No client matches this view.</EmptyState>
        ) : (
          <HqTable clients={shown} money={money} />
        )}
      </section>
      {health && <HqErrors errors={health.errors} />}
    </div>
  );
}
