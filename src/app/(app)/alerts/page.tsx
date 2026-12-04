import { Bell } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { AlertLine, type AlertRow, MarkAllRead } from "@/components/notification-bell";
import { PageHeader } from "@/components/page-header";
import { SystemHealth } from "@/components/system-health";
import { getMemberRoles, rows } from "@/lib/data/load";
import { loadHealth } from "@/lib/hq/health";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Alerts" };

const ALERT_LIMIT = 200;

// The signed-in member's team alerts (engine Task 82), newest first, across the clients they reach (row-level security: their own alerts
// only, never a Deleted client's). Texts to the team are not built yet (EN136), so this page has no phone settings.
export default async function AlertsPage() {
  const supabase = await createServerSupabase();
  // System health (broker P0 final review): the health check's problems, each with what to do, for owners, as Agency HQ showed them
  const health = getMemberRoles().then((all) => (all.some((member) => member.role === "owner") ? loadHealth() : null));
  const [list, unread] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, client_id, text, link, repeats, read_at, last_at, engine_key, clients(name, timezone)")
      .order("last_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(ALERT_LIMIT + 1), // one more than shown, to know whether there are more
    supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
  ]);
  const found = rows(list, "load the alerts") as AlertRow[];
  if (unread.error) console.error("could not count the unread alerts", { code: unread.error.code });
  const alerts = found.slice(0, ALERT_LIMIT);
  const system = await health;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Alerts"
        intro="What your workflows flagged for the team, newest first, across the clients you work on."
        actions={<MarkAllRead unread={unread.count ?? 0} />}
      />
      {system && <SystemHealth problems={system.problems} errors={system.errors} notApp={system.notApp} />}
      {alerts.length === 0 ? (
        <EmptyState icon={Bell} title="No alerts">
          A workflow&apos;s &quot;Notify the team&quot; step can send you alerts here, newest first.
        </EmptyState>
      ) : (
        <ul aria-label="Alerts" className="flex flex-col gap-3">
          {alerts.map((alert) => (
            <li key={alert.id} className="card p-4">
              <AlertLine alert={alert} />
            </li>
          ))}
        </ul>
      )}
      {found.length > ALERT_LIMIT && <p className="meta">Showing the newest {ALERT_LIMIT} alerts.</p>}
    </div>
  );
}
