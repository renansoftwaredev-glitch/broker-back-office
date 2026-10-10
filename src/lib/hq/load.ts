import "server-only";
import { canManageBilling, getMemberRoles, getPackNames, rows } from "@/lib/data/load";
import type { FundingFile } from "@/lib/funding/hq";
import { billableClientIds, type HqListClient, type HqTiles, type RawHqRow, summarizeHq, toHqRows, withFundingStuck } from "@/lib/hq/summary";
import { toSidebarClients } from "@/lib/shell";
import { createServerSupabase } from "@/lib/supabase/server";

// Every client the viewer can reach, flagged and totalled. Runs through the RLS client only: the database decides which rows and which
// billing columns the viewer gets, and the flags below only decide what to show.
// - `money`: the viewer manages billing in at least one agency. It shows the billing columns and the two money tiles.
// - `billable` (per client): the viewer manages billing in that client's agency. In another agency where they are staff, the database
//   sends no billing columns for the client, and its Billing and fee cells say "not shown" instead of "No billing record".
// - "Funding files stuck" (Funding Task 29, FC46): one funding_files() call for every reachable active client, never one per client,
//   keeping open files only (a closed file is never stuck). It reads no money table, so staff get the count and nothing else.
// ponytail: PostgREST returns at most 1,000 rows (max_rows in supabase/config.toml), so an agency with more clients sees a partial HQ.
// Page the call, or move the totals into SQL, when an agency gets near that. The same cap holds for the open funding files across all
// clients (one row per deal): past 1,000 some stuck files go uncounted; count them in SQL then.
export async function loadHq(): Promise<{ clients: HqListClient[]; tiles: HqTiles; money: boolean }> {
  const supabase = await createServerSupabase();
  const [summary, funding, roles, packs, agencies] = await Promise.all([
    supabase.rpc("agency_hq_summary"),
    supabase.rpc("funding_files").eq("stage_kind", "open").order("opportunity_id"), // a fixed order, so the 1,000-row cap drops the same rows each load
    getMemberRoles(),
    getPackNames(),
    supabase.from("clients").select("id, agency_id"),
  ]);
  const money = canManageBilling(roles);
  // The generated type marks every column of agency_hq_summary non-null. They are null for staff and for a client without a billing
  // record (and the dates when there is nothing to date), so the rows are read as the hand-written RawHqRow (src/lib/hq/summary.ts).
  // funding_files rows are read as FundingFile for the same reason: its generated type marks every column non-null.
  const files = rows(funding, "load the funding files") as FundingFile[];
  const hqRows = withFundingStuck(toHqRows(rows(summary, "load the agency summary") as RawHqRow[]), files, new Date());
  const { clients, tiles } = summarizeHq(hqRows, money);
  const billable = billableClientIds(rows(agencies, "load the clients' agencies"), (agencyId) => canManageBilling(roles, agencyId));

  // "HVAC pack v1": the label the sidebar's client switcher shows.
  const labels = new Map(
    toSidebarClients(
      hqRows.map((r) => ({ id: r.client_id, name: r.name, timezone: r.timezone, pack_key: r.pack_key, pack_version: r.pack_version })),
      rows(packs, "load the pack names"),
    ).map((client) => [client.id, client.pack]),
  );
  return {
    clients: clients.map((client) => ({ ...client, pack: labels.get(client.client_id) ?? null, billable: billable.has(client.client_id) })),
    tiles,
    money,
  };
}
