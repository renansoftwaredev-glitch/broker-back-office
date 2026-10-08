import "server-only";
import { canManageBilling, getMemberRoles, getPackNames, rows } from "@/lib/data/load";
import { isBillingStatus } from "@/lib/hq/flags";
import { type HqClient, type HqRow, type HqTiles, summarizeHq } from "@/lib/hq/summary";
import { toSidebarClients } from "@/lib/shell";
import { createServerSupabase } from "@/lib/supabase/server";

// The generated type marks every column of agency_hq_summary non-null and billing_status a plain string. The columns are null for staff and
// for a client without a billing record (and the dates when there is nothing to date), so the rows are read as the hand-written HqRow
// (src/lib/hq/summary.ts), with billing_status still a string until the guard below checks it.
type Raw = Omit<HqRow, "billing_status"> & { billing_status: string | null };

// Every client the viewer can reach, flagged and totalled. Runs through the RLS client only: the database decides which rows and which
// billing columns the viewer gets, and `money` only decides what to show. `money` is true for owners and admins; staff get no billing data.
// ponytail: PostgREST returns at most 1,000 rows (max_rows in supabase/config.toml), so an agency with more clients sees a partial HQ.
// Page the call, or move the totals into SQL, when an agency gets near that.
export async function loadHq(): Promise<{ clients: (HqClient & { pack: string | null })[]; tiles: HqTiles; money: boolean }> {
  const supabase = await createServerSupabase();
  const [summary, roles, packs] = await Promise.all([supabase.rpc("agency_hq_summary"), getMemberRoles(), getPackNames()]);
  const money = canManageBilling(roles);
  const hqRows: HqRow[] = (rows(summary, "load the agency summary") as Raw[]).map((raw) => ({
    ...raw,
    billing_status: raw.billing_status !== null && isBillingStatus(raw.billing_status) ? raw.billing_status : null,
  }));
  const { clients, tiles } = summarizeHq(hqRows, money);

  // "HVAC pack v1": the label the sidebar's client switcher shows.
  const labels = new Map(
    toSidebarClients(
      hqRows.map((r) => ({ id: r.client_id, name: r.name, timezone: r.timezone, pack_key: r.pack_key, pack_version: r.pack_version })),
      rows(packs, "load the pack names"),
    ).map((client) => [client.id, client.pack]),
  );
  return { clients: clients.map((client) => ({ ...client, pack: labels.get(client.client_id) ?? null })), tiles, money };
}
