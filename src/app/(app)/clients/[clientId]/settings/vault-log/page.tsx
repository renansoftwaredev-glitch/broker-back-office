import { notFound } from "next/navigation";
import { FundingOnly } from "@/components/funding-only";
import { AppLink } from "@/components/app-link";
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
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {ACCESS_WORDS.lead} Times are in {client.name}&apos;s time zone.
      </p>
      {shown.length === 0 ? (
        <p className="text-sm">{page > 0 ? ACCESS_WORDS.noMore : ACCESS_WORDS.empty}</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">{ACCESS_WORDS.title}</caption>
            <thead>
              <tr>
                {["When", "Who", "What", "Deal or contact", "Action", "Reason"].map((heading) => (
                  <th key={heading} scope="col">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.key}>
                  <td className="whitespace-nowrap">{row.when}</td>
                  <td className="[overflow-wrap:anywhere]">{row.who}</td>
                  <td>{row.what}</td>
                  <td className="[overflow-wrap:anywhere]">{row.where}</td>
                  <td>{row.action}</td>
                  <td className="[overflow-wrap:anywhere]">{row.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
