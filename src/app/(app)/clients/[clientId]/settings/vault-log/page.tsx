import { notFound } from "next/navigation";
import { FundingOnly } from "@/components/funding-only";
import { AppLink } from "@/components/app-link";
import { SettingsHead } from "@/components/page-header";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { getClient, getClientPowers, param, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { isFundingPack } from "@/lib/funding/authorizations";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";
import { ACCESS_WORDS, accessLogRows, type AccessLogRow } from "@/lib/vault/access-log";

export const metadata = { title: "Vault access log" };

const PER_PAGE = 50;
// fix round 1, M2: a page past this one shows "No older entries" (its offset stays inside the function's int)
const MAX_PAGE = 1_000_000;

// A table on a wide screen; on a phone each entry is a row of the app's own (DataList): when, with the action on its right, then who and what,
// then the deal or contact and the reason (QA-1 A20, F36: the six columns no longer scroll sideways out of a keyboard's reach).
const below = "[overflow-wrap:anywhere] max-md:text-sm max-md:text-muted-foreground";
const COLUMNS: DataColumn<ReturnType<typeof accessLogRows>[number]>[] = [
  { header: "When", phone: "title", className: "whitespace-nowrap max-md:font-semibold", cell: (row) => row.when },
  { header: "Who", phone: "meta", className: "[overflow-wrap:anywhere] max-md:font-normal", cell: (row) => row.who },
  { header: "What", phone: "meta", cell: (row) => row.what },
  { header: "Deal or contact", phone: "below", className: below, cell: (row) => row.where },
  { header: "Action", phone: "aside", cell: (row) => row.action },
  { header: "Reason", phone: "below", className: below, cell: (row) => row.reason },
];

// The client's vault access log (Funding Task 36, FR58), 50 rows to a page, newest first: when (the client's time zone), who, what (the
// item's class and number, never a file name or a value), the deal or contact it belongs to, the action and the reason given. Funding and credit-repair clients only, and
// owners and admins only, as the log's own select policy says (staff with the vault grant do not read it): anyone else gets a 404. It sits
// in Settings beside Access, where the vault grants are given, because it is the owners' and admins' area and the vault serves both packs;
// Funding HQ's Vault alerts link here.
export default async function VaultLogPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/vault-log">) {
  const id = parseId((await params).clientId);
  const [client, powers] = await Promise.all([getClient(id), getClientPowers(id)]); // the powers need only the id: one round trip, not two
  if (!isFundingPack(client.pack_key)) return <FundingOnly clientId={client.id} what="Vault access logs" />;
  if (!powers.admin) notFound();
  const page = Math.min(positiveInt(param((await searchParams).page)) ?? 1, MAX_PAGE) - 1; // the address counts pages from 1
  const supabase = await createServerSupabase();
  const [entries, team] = await Promise.all([
    // one more than a page: tells whether there is a next page
    supabase.rpc("vault_access_page", { p_client_id: client.id, p_offset: page * PER_PAGE, p_limit: PER_PAGE + 1 }),
    getClientTeam(client.id),
  ]);
  const found = rows(entries, "load the vault access log") as AccessLogRow[]; // the generated types mark every column non-null
  const shown = accessLogRows(found.slice(0, PER_PAGE), new Map(team.map((m) => [m.userId, m.email])), client.timezone);
  const href = (pageNumber: number) => `/clients/${client.id}/settings/vault-log${pageNumber > 1 ? `?page=${pageNumber}` : ""}`;

  return (
    <div className="flex flex-col gap-6">
      <SettingsHead slug="vault-log" intro={`${ACCESS_WORDS.lead} Times are in ${client.name}'s time zone.`} />
      {shown.length === 0 ? (
        <p className="text-sm">{page > 0 ? ACCESS_WORDS.noMore : ACCESS_WORDS.empty}</p>
      ) : (
        <DataList caption={ACCESS_WORDS.title} rows={shown} rowKey={(row) => row.key} columns={COLUMNS} />
      )}
      {(page > 0 || found.length > PER_PAGE) && (
        <nav aria-label="Vault access log pages" className="flex gap-4 text-sm">
          {page > 0 && <AppLink href={href(page)}>{ACCESS_WORDS.newer}</AppLink>}
          {found.length > PER_PAGE && <AppLink href={href(page + 2)}>{ACCESS_WORDS.older}</AppLink>}
        </nav>
      )}
    </div>
  );
}
