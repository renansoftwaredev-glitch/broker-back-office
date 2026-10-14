import { Building2 } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { StateDeadlines } from "@/components/funding/deadlines";
import { HqErrors, HqHealth } from "@/components/hq-health";
import { GettingStarted } from "@/components/getting-started";
import { HqNumbers, HqTable } from "@/components/hq-panels";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getMemberRoles, rows } from "@/lib/data/load";
import { deadlineLine, skippedLine } from "@/lib/funding/deadlines";
import { loadAgencyChecklist } from "@/lib/home/load";
import { loadHealth } from "@/lib/hq/health";
import { loadHq } from "@/lib/hq/load";
import { filterHq, parseShow } from "@/lib/hq/summary";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "HQ" };

const SHOWING = { attention: "clients that need attention", renewals: "renewals due", billed: "billed clients" } as const;

// The whole agency at a glance: the numbers, the state deadlines of its funding clients (engine Task 90; shown while it has a funding client),
// then one row per client with its flags. The tiles link here with ?show= (words only, no ids).
export default async function HqPage({ searchParams }: PageProps<"/hq">) {
  const supabase = await createServerSupabase();
  const [{ clients, tiles, money }, roles, deadlineRows, skippedRows] = await Promise.all([
    loadHq(),
    getMemberRoles(),
    supabase.rpc("state_deadlines_due"),
    supabase.rpc("state_deadlines_skipped"),
  ]);
  const now = new Date();
  const zones = new Map(clients.map((c) => [c.client_id, c.timezone]));
  const deadlines = rows(deadlineRows, "load the state deadlines").map((r) =>
    deadlineLine(r, { today: localDate(now, zones.get(r.client_id) ?? "UTC"), canMark: canManageBilling(roles, r.agency_id), named: true }),
  );
  const skipped = rows(skippedRows, "load the deadlines that do not apply").map((r) => skippedLine(r, { canMark: canManageBilling(roles, r.agency_id), named: true }));
  // review M2: mounted while a funding client is in view, so the last line marked done keeps its status line and focus
  const funding = clients.some((c) => c.pack_key === "funding");
  // Health and Errors (Task 89) are for agency owners; the database shows them to nobody else
  const health = roles.some((member) => member.role === "owner") ? await loadHealth() : null;
  const requested = parseShow((await searchParams).show);
  // Staff have no billing data, so the money filters mean nothing to them: the page shows everyone and does not say it is filtered.
  const show = !money && (requested === "renewals" || requested === "billed") ? null : requested;
  const shown = filterHq(clients, show, money);
  const count = clients.length;
  // owners and admins: the agency's own Getting started, until its four steps are done (Task 96d)
  const ready = await loadAgencyChecklist(roles, clients);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Agency HQ"
        intro="Every client at a glance: what needs you, and how each business is doing."
        meta={`${count.toLocaleString("en-US")} active client${count === 1 ? "" : "s"}`}
      />
      {ready && !ready.complete && <GettingStarted title="Get the agency ready" checklist={ready} />}
      <HqNumbers tiles={tiles} money={money} />
      {health && <HqHealth problems={health.problems} />}
      {funding && <StateDeadlines lines={deadlines} skipped={skipped} />}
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
      <p className="meta max-w-prose">
        Install the app on your phone: on iPhone, open this page in Safari, tap Share, then Add to Home Screen. On Android, open the Chrome
        menu and tap Install app.
      </p>
    </div>
  );
}
