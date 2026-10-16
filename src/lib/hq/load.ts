import "server-only";
import { canManageBilling, getClients, getMemberRoles, getPackNames, rows } from "@/lib/data/load";
import type { FundingFile } from "@/lib/funding/hq";
import { type StuckFile, stuckFiles } from "@/lib/hq/attention";
import { cityFromAddress, type SetupFacts, setUpClients } from "@/lib/hq/setup";
import { billableClientIds, type HqListClient, type HqTiles, type RawHqRow, summarizeHq, toHqRows, withFundingStuck } from "@/lib/hq/summary";
import { createServerSupabase } from "@/lib/supabase/server";

// Every client the viewer can reach, flagged and totalled. Runs through the RLS client only: the database decides which rows and which
// billing columns the viewer gets, and the flags below only decide what to show.
// - `money`: the viewer manages billing in at least one agency. It shows the billing columns and the two money tiles.
// - `billable` (per client): the viewer manages billing in that client's agency. In another agency where they are staff, the database
//   sends no billing columns for the client, and its Billing and fee cells say "not shown" instead of "No billing record".
// - "x of y set up" (Task 98-1 fix I-2, carry C33): each client's Getting started facts come with its agency_hq_summary row (Task 92-9,
//   carry C126), so the count and the city read nothing more, whatever the number of clients.
// - "Funding files stuck" (Funding Task 29, FC46): one funding_files() call for every reachable active client, never one per client,
//   keeping open files only (a closed file is never stuck). It reads no money table, so staff get the count and nothing else. `stuck` names
//   each stuck file with its first reason, for the Needs you list (Task 98-1c).
// ponytail: PostgREST returns at most 1,000 rows (max_rows in supabase/config.toml), so an agency with more clients sees a partial HQ.
// Page the call, or move the totals into SQL, when an agency gets near that. The same cap holds for the open funding files across all
// clients (one row per deal): past 1,000 some stuck files go uncounted; count them in SQL then.
const setUpSummary = (ids: number[], done: Set<number>) => ({ done: done.size, next: ids.find((id) => !done.has(id)) ?? null });

export async function loadHq(): Promise<{ clients: HqListClient[]; tiles: HqTiles; money: boolean; stuck: StuckFile[]; setUp: { done: number; next: number | null } }> {
  const supabase = await createServerSupabase();
  const [summary, funding, roles, packs, agencies] = await Promise.all([
    supabase.rpc("agency_hq_summary"),
    supabase.rpc("funding_files").eq("stage_kind", "open").order("opportunity_id"), // a fixed order, so the 1,000-row cap drops the same rows each load
    getMemberRoles(),
    getPackNames(),
    getClients(), // the app shell's list when the layout read it (Task 99)
  ]);
  const money = canManageBilling(roles);
  // The generated type marks every column of agency_hq_summary non-null. They are null for staff and for a client without a billing
  // record (and the dates when there is nothing to date), so the rows are read as the hand-written RawHqRow (src/lib/hq/summary.ts).
  // funding_files rows are read as FundingFile for the same reason: its generated type marks every column non-null.
  const files = rows(funding, "load the funding files") as FundingFile[];
  const now = new Date();
  const summaryRows = rows(summary, "load the agency summary") as unknown as (RawHqRow & SetupFacts)[]; // connections is typed Json
  const hqRows = withFundingStuck(toHqRows(summaryRows), files, now);
  const { clients, tiles } = summarizeHq(hqRows, money);
  const billable = billableClientIds(rows(agencies, "load the clients' agencies"), (agencyId) => canManageBilling(roles, agencyId));

  const ids = clients.map((client) => client.client_id);
  const addresses = new Map(summaryRows.map((row) => [row.client_id, row.location_address]));
  // "HVAC · Chicago": the pack's name (newest version first, so the first name seen for a key is the current one) and the city of the
  // client's first location when its address names one (review M-1: never a city guessed from the time zone).
  const names = new Map<string, string>();
  for (const pack of rows(packs, "load the pack names")) if (!names.has(pack.key)) names.set(pack.key, pack.name);
  const city = (id: number) => cityFromAddress(addresses.get(id));
  const label = (client: { client_id: number; pack_key: string | null }) =>
    [client.pack_key ? (names.get(client.pack_key) ?? client.pack_key) : null, city(client.client_id)].filter(Boolean).join(" · ") || null;
  return {
    clients: clients.map((client) => ({ ...client, pack: label(client), billable: billable.has(client.client_id) })),
    tiles,
    money,
    stuck: stuckFiles(files, now),
    // 98-1 re-review N-2: the count links to the first client not set up yet (its Home holds the checklist), in the table's order
    setUp: setUpSummary(ids, setUpClients(summaryRows)),
  };
}
