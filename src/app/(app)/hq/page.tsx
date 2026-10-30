import { Building2, Plus } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { AttentionList } from "@/components/attention-list";
import { EmptyState } from "@/components/empty-state";
import { GettingStarted } from "@/components/getting-started";
import { HqSystemHealth } from "@/components/hq-health";
import { HqOutreach } from "@/components/hq-outreach";
import { HqNumbers, HqTable } from "@/components/hq-panels";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getMemberRoles, rows } from "@/lib/data/load";
import { deadlineLine } from "@/lib/funding/deadlines";
import { loadAgencyChecklist } from "@/lib/home/load";
import { needsYou } from "@/lib/hq/attention";
import { loadHealth } from "@/lib/hq/health";
import { loadHq } from "@/lib/hq/load";
import { loadOutreachTile } from "@/lib/hq/outreach";
import { filterHq, parseShow } from "@/lib/hq/summary";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "HQ" };

const SHOWING = { attention: "clients that need attention", renewals: "renewals due", billed: "billed clients" } as const;

// The agency's front door (Task 98-1c, mock-98-hq): what needs a person first (every client's flags, the state deadlines of its funding
// clients and its stuck funding files, each with one button to where it is fixed), then four numbers, then one row per client, then one
// line of system health for owners. The tiles link here with ?show= (words only, no ids). Task R6e-1: "Outreach needs you" for a member of
// Trifecta's own account, under Needs you. Marking a deadline done or not applying happens on
// the client's Funding HQ, where its official source is.
export default async function HqPage({ searchParams }: PageProps<"/hq">) {
  const supabase = await createServerSupabase();
  // Each read starts as soon as what it needs is known (Task 99): Health and Errors (Task 89) are for the owners of the platform's own
  // agency (R6f-3; asked only of owners here), and the database shows them to nobody else; the agency's own Getting started (Task 96d) is
  // for owners and admins, until its four steps are done.
  const hq = loadHq();
  const hqClients = hq.then((read) => read.clients);
  hqClients.catch(() => {}); // unread for staff (no checklist): hq's own failure surfaces through the Promise.all below
  const rolesRead = getMemberRoles();
  const [{ clients, tiles, money, stuck, setUp }, roles, deadlineRows, health, ready, outreach] = await Promise.all([
    hq,
    rolesRead,
    supabase.rpc("state_deadlines_due"),
    rolesRead.then((all) => (all.some((member) => member.role === "owner") ? loadHealth() : null)),
    rolesRead.then((all) => loadAgencyChecklist(all, hqClients)),
    loadOutreachTile(),
  ]);
  const now = new Date();
  const zones = new Map(clients.map((c) => [c.client_id, c.timezone]));
  const deadlines = rows(deadlineRows, "load the state deadlines").map((r) =>
    deadlineLine(r, { today: localDate(now, zones.get(r.client_id) ?? "UTC"), canMark: canManageBilling(roles, r.agency_id), named: true }),
  );
  const requested = parseShow((await searchParams).show);
  // Staff have no billing data, so the money filters mean nothing to them: the page shows everyone and does not say it is filtered.
  const show = !money && (requested === "renewals" || requested === "billed") ? null : requested;
  const shown = filterHq(clients, show, money);
  const count = clients.length;
  const items = needsYou(clients, deadlines, stuck);
  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="Agency HQ"
        intro={INTROS.hq}
        meta={
          <>
            <span>{`${count.toLocaleString("en-US")} active client${count === 1 ? "" : "s"}`}</span>
            {/* carry C33 (direction §3.2): how many clients have finished Getting started */}
            {count > 0 && (
              <>
                {" · "}
                {setUp.next === null ? (
                  `${setUp.done.toLocaleString("en-US")} of ${count.toLocaleString("en-US")} set up`
                ) : (
                  <AppLink
                    href={`/clients/${setUp.next}`}
                    aria-label={`${setUp.done.toLocaleString("en-US")} of ${count.toLocaleString("en-US")} set up. Open the first one not set up yet: ${clients.find((c) => c.client_id === setUp.next)?.name ?? "a client"}`}
                  >{`${setUp.done.toLocaleString("en-US")} of ${count.toLocaleString("en-US")} set up`}</AppLink>
                )}
              </>
            )}
          </>
        }
        actions={
          money && (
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
      {ready && !ready.complete && <GettingStarted title="Get the agency ready" checklist={ready} compact />}
      {count > 0 && (
        <AttentionList
          id="needs"
          limit={6}
          title="Needs you"
          items={items}
          empty="Nothing needs you today. Every client is running without a flag."
          aside={items.length > 0 && <AppLink href="/hq?show=attention#clients" className="inline-flex min-h-6 items-center text-sm">See every client&apos;s flags</AppLink>}
        />
      )}
      {outreach && <HqOutreach tile={outreach} />}
      <HqNumbers tiles={tiles} money={money} clients={clients} />
      <section aria-labelledby="clients-heading" id="clients" className="flex scroll-mt-6 flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 id="clients-heading" className="section-title">Clients</h2>
          <AppLink href="/clients" className="inline-flex min-h-6 items-center text-sm">All clients</AppLink>
        </div>
        {/* Always on the page and empty when unfiltered, so a screen reader announces it when a tile filters the list (a region added
            together with its text is often not announced). */}
        <p role="status" className="meta">
          {show && (
            <>
              Showing {SHOWING[show]}. <AppLink href="/hq#clients">Show all clients</AppLink>
            </>
          )}
        </p>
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
      {health && <HqSystemHealth problems={health.problems} errors={health.errors} notApp={health.notApp} />}
    </div>
  );
}
