import { notFound } from "next/navigation";
import {
  type FundedFile, FundingNumbers, FundedFiles, LenderScorecard, type MoneyFigures, numberCells, StuckFiles, type StuckFile, UpkeepList, VaultAlerts, vaultBursts,
} from "@/components/funding/hq-panels";
import { StateDeadlines } from "@/components/funding/deadlines";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { deadlineLine, skippedLine } from "@/lib/funding/deadlines";
import { type FundingFile, fundingTiles, type LenderStat, scorecardRows, type StuckReason, stuckReasons, upkeepAlerts } from "@/lib/funding/hq";
import { dayWords } from "@/lib/funding/lenders";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { addDays, daysBetween, localDate } from "@/lib/time";

export const metadata = { title: "Funding HQ" };

// The stuck reasons that come from the lender hub's records: a submission with no decision, an overdue stip, an expiring offer.
const LENDER_REASONS: StuckReason[] = ["no_decision", "stip", "offer_expiring"];

// A funding client's Funding HQ (Funding Task 29, spec §9.3): the numbers, the stuck files, this year's funded files, the lender
// scorecard, upkeep and, for owners and admins, vault alerts; and the state deadlines not yet done (engine Task 90), marked done by owners
// and admins. Funding clients only; any other client gets a 404. Every figure is read
// through row-level security for the viewer:
//  * The fee and commission figures are loaded only for holders of the money power (FR49), so nobody else's page or RSC payload can
//    carry them, whatever the database would answer.
//  * Vault alerts are loaded only for owners and admins (the log's own policy says the same).
//  * Funding HQ is the funding pack's; its lender scorecard, the Upkeep panel (lenders and the broker profile's insurance), the commission
//    tiles and the stuck reasons that come from submissions (no decision, a stip overdue, an offer expiring) are the lender hub's, read and
//    shown only when the client's plan holds it (plans spec §9.4).
// The generated types mark every column of the funding RPCs non-null; the rows are read as the hand-written types of hq.ts.
export default async function FundingHqPage({ params }: PageProps<"/clients/[clientId]/funding">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const id = client.id;
  const now = new Date();
  const today = localDate(now, client.timezone);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const monthStart = `${today.slice(0, 7)}-01`;
  const supabase = await createServerSupabase();
  const [powers, lenderHub] = await Promise.all([getClientPowers(id), moduleOn(id, "lender_hub")]);
  const mine = { client_id: id };

  const [fileRows, statRows, profile, moneyRows, fees, commissions, bursts, team, deadlineRows, skippedRows] = await Promise.all([
    // the files the page reads: open ones (stuck), funded this year (tiles, list), and links made since the day before this month began
    // (the documents tile puts each link on the client's calendar itself). The day before keeps any zone's first of the month in.
    // ponytail: PostgREST returns at most 1,000 rows (max_rows), so a client with more files than that in these three groups sees partial
    // figures; move the tiles into SQL then.
    supabase
      .rpc("funding_files", { p_client_id: id })
      .or(`stage_kind.eq.open,funded_on.gte.${yearStart},link_created_at.gte.${addDays(monthStart, -1)}`)
      .order("opportunity_id"),
    lenderHub ? supabase.rpc("funding_lender_stats", { p_client_id: id, p_from: yearStart, p_to: today }) : null,
    lenderHub ? supabase.from("broker_profiles").select("insurance_expires_on").match(mine).maybeSingle() : null,
    powers.money ? supabase.rpc("funding_money_stats", { p_client_id: id, p_from: monthStart, p_to: today }) : null,
    powers.money ? supabase.from("deal_fees").select("id", { count: "exact", head: true }).match(mine) : null,
    powers.money ? supabase.from("commissions").select("id", { count: "exact", head: true }).match(mine) : null,
    powers.admin ? supabase.rpc("vault_open_bursts", { p_client_id: id }) : null,
    powers.admin ? getClientTeam(id) : [],
    supabase.rpc("state_deadlines_due", { p_client_id: id }),
    supabase.rpc("state_deadlines_skipped", { p_client_id: id }),
  ]);
  const files = rows(fileRows, "load the funding files") as FundingFile[];
  const stats = statRows ? (rows(statRows, "load the lender figures") as unknown as LenderStat[]) : []; // decline_codes is typed Json
  const insurance = profile ? (row(profile, "load the broker profile")?.insurance_expires_on ?? null) : null;

  let money: MoneyFigures | null = null;
  if (moneyRows && fees && commissions) {
    const [m] = rows(moneyRows, "load the fee and commission figures");
    row(fees, "count the fee lines"); // a failed count is an error page, as any failed query
    row(commissions, "count the commission lines");
    if (m) money = { ...m, hasFees: (fees.count ?? 0) > 0, hasCommissions: (commissions.count ?? 0) > 0 };
  }

  const stuck: StuckFile[] = files
    .map((f) => ({ f, reasons: stuckReasons(f, now).flatMap((r) => (lenderHub || !LENDER_REASONS.includes(r.reason) ? [r.text] : [])) }))
    .filter(({ reasons }) => reasons.length > 0)
    .sort((a, b) => (a.f.entered_stage_at ?? "~").localeCompare(b.f.entered_stage_at ?? "~") || a.f.opportunity_id - b.f.opportunity_id) // oldest in its stage first
    .map(({ f, reasons }) => ({ id: f.opportunity_id, name: f.name, stage: f.stage_name, reasons }));
  const funded: FundedFile[] = files
    .filter((f) => f.stage_kind === "won" && f.funded_cents !== null && f.funded_on !== null && f.funded_on >= yearStart)
    .sort((a, b) => b.funded_on!.localeCompare(a.funded_on!) || b.opportunity_id - a.opportunity_id)
    .map((f) => ({
      id: f.opportunity_id,
      name: f.name,
      cents: f.funded_cents!,
      fundedOn: dayWords(f.funded_on!),
      days: f.created_on === null ? null : daysBetween(f.created_on, f.funded_on!),
    }));
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const deadlines = rows(deadlineRows, "load the state deadlines").map((r) => deadlineLine(r, { today, canMark: powers.admin, named: false }));
  const skipped = rows(skippedRows, "load the deadlines that do not apply").map((r) => skippedLine(r, { canMark: powers.admin, named: false }));
  const alerts = bursts ? vaultBursts(rows(bursts, "load the vault alerts"), emails) : null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="page-title">Funding HQ</h1>
        <p className="meta">As of {dayWords(today)}, in {client.name}&apos;s time zone.</p>
        {files.length === 1000 && <p className="meta">Showing the first 1,000 files; some may be missing.</p>}
      </div>
      <FundingNumbers cells={numberCells(id, fundingTiles(files, today), money, lenderHub)} />
      <StateDeadlines lines={deadlines} skipped={skipped} />
      <StuckFiles clientId={id} files={stuck} />
      <FundedFiles clientId={id} files={funded} />
      {lenderHub && <LenderScorecard clientId={id} rows={scorecardRows(stats)} period={`from ${dayWords(yearStart)} to ${dayWords(today)}`} />}
      {lenderHub && <UpkeepList alerts={upkeepAlerts(stats, { insurance_expires_on: insurance }, today)} />}
      {alerts && <VaultAlerts clientId={id} bursts={alerts} timeZone={client.timezone} />}
    </div>
  );
}
