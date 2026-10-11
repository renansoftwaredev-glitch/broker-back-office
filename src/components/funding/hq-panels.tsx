import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { formatCount, formatDateTime } from "@/lib/format";
import { FEES_COLLECTED_LABEL, type fundingTiles, type scorecardRows, type upkeepAlerts } from "@/lib/funding/hq";
import { usd } from "@/lib/proposals/figure";
import { ACCESS_WORDS } from "@/lib/vault/access-log";
import { vaultActor } from "@/lib/vault/files";

// The panels of a funding client's Funding HQ (Funding Task 29, spec §9.3). Server components only: they render words, and no row they
// are given reaches the browser as data. Facts only: every figure says what it counts, and an empty one says "none yet".

const NONE = "none yet";

export type MoneyFigures = {
  fees_invoiced_cents: number;
  fees_collected_cents: number;
  fees_outstanding_cents: number;
  commissions_expected_cents: number;
  commissions_received_cents: number;
  commissions_late: number;
  hasFees: boolean; // the client has at least one fee line, so a 0 is a true 0
  hasCommissions: boolean;
};

export type Cell = { label: string; period: string | null; value: string; href: string; action: string };

// The Numbers tiles. The flows (invoiced, collected, expected, received) count this month; outstanding and late are balances as of today.
// Funded volume and the median read the files' own figures (anyone on the client); the fee and commission tiles come
// only when `money` is given, which the page loads only for holders of the money power (FR49). An empty value says "none yet", never
// "$0": funded sums are never 0 once a file is funded (Mark funded refuses 0), and a fee or commission 0 is shown only when such rows exist.
// The commission tiles are the lender hub's (plans spec §9.4): without `lenderHub` only the fee tiles come.
export function numberCells(clientId: number, tiles: ReturnType<typeof fundingTiles>, money: MoneyFigures | null, lenderHub: boolean): Cell[] {
  const base = `/clients/${clientId}/funding`;
  // The only list the page has for these tiles is this year's funded files. Fee and commission figures can come from deals funded in earlier
  // years and the list shows no fees, so those tiles say what opens and that it does not itemize the figure.
  const funded = { href: `${base}#funded`, action: "Go to the files funded this year" };
  const notListed = { href: `${base}#funded`, action: "Go to the files funded this year; that list does not itemize this figure" };
  const amount = (cents: number) => (cents > 0 ? usd(cents) : NONE);
  const { complete, total } = tiles.completeDocs7d;
  const median = tiles.medianDaysToFund;
  const cells: Cell[] = [
    { label: "Funded this month", period: null, value: amount(tiles.fundedMonthCents), ...funded },
    { label: "Funded this year", period: null, value: amount(tiles.fundedYearCents), ...funded },
    {
      label: "Complete documents within 7 days",
      period: "links made this month",
      value: total === 0 ? NONE : `${complete} of ${total}`,
      href: `${base}#stuck`,
      action: "Go to the stuck files; that list does not show these links",
    },
    {
      label: "Median days from application to funded",
      period: "this year",
      value: median === null ? NONE : `${+median.toFixed(1)} day${median === 1 ? "" : "s"}`,
      ...funded,
    },
  ];
  if (money === null) return cells;
  const fee = (cents: number) => (money.hasFees ? usd(cents) : NONE);
  const commission = (cents: number) => (money.hasCommissions ? usd(cents) : NONE);
  return [
    ...cells,
    { label: "Fees invoiced", period: "this month", value: fee(money.fees_invoiced_cents), ...notListed },
    { label: FEES_COLLECTED_LABEL, period: "this month", value: fee(money.fees_collected_cents), ...notListed },
    { label: "Fees outstanding", period: null, value: fee(money.fees_outstanding_cents), ...notListed },
    ...(lenderHub
      ? [
          { label: "Commissions expected", period: "due this month", value: commission(money.commissions_expected_cents), ...notListed },
          { label: "Commissions received", period: "this month", value: commission(money.commissions_received_cents), ...notListed },
          { label: "Commissions late", period: null, value: money.hasCommissions ? formatCount(money.commissions_late) : NONE, ...notListed },
        ]
      : []),
  ];
}

// One card split by hairlines into cells, as the Agency HQ numbers are. Each whole cell is one link, named by its figure and where it goes.
export function FundingNumbers({ cells }: { cells: Cell[] }) {
  return (
    <section aria-labelledby="numbers-heading" className="flex flex-col gap-3">
      <h2 id="numbers-heading" className="section-title">Numbers</h2>
      <div className="card overflow-hidden">
        <ul className={`grid gap-px bg-border sm:grid-cols-2 ${cells.length > 4 ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}>
          {cells.map(({ label, period, value, href, action }) => (
            <li key={label} className="bg-card">
              <Link
                href={href}
                aria-label={`${label}${period ? `, ${period}` : ""} ${value}. ${action}`}
                className="flex h-full flex-col gap-1 p-5 hover:bg-accent focus-visible:outline-offset-[-4px]"
              >
                <span className="meta flex items-start justify-between gap-2">
                  <span>
                    {label}
                    {period && <span className="block">{period}</span>}
                  </span>
                  <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
                </span>
                <span className="min-w-0 text-2xl leading-none font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">{value}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Panel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="card flex min-w-0 scroll-mt-6 flex-col gap-3 p-5">
      <h2 id={`${id}-heading`} className="section-title">{title}</h2>
      {children}
    </section>
  );
}

export type StuckFile = { id: number; name: string; stage: string; reasons: string[] };

// Open files with a stuck reason, oldest in its stage first; each links to its deal and gives every reason in words (stuckReasons).
export function StuckFiles({ clientId, files }: { clientId: number; files: StuckFile[] }) {
  return (
    <Panel id="stuck" title="Stuck files">
      {files.length === 0 ? (
        <p className="meta">No file is stuck.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {files.map((file) => (
            <li key={file.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <span>
                <AppLink href={`/clients/${clientId}/opportunities/${file.id}`} className="font-medium">{file.name}</AppLink>
                <span className="meta"> · {file.stage}</span>
              </span>
              <ul className="list-disc pl-5 text-sm">
                {file.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export type FundedFile = { id: number; name: string; cents: number; fundedOn: string; days: number | null };

// This year's funded files, newest first: the list the funded and money tiles open.
export function FundedFiles({ clientId, files }: { clientId: number; files: FundedFile[] }) {
  return (
    <Panel id="funded" title="Funded this year">
      {files.length === 0 ? (
        <p className="meta">No file funded this year yet.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
              <AppLink href={`/clients/${clientId}/opportunities/${file.id}`} className="font-medium">{file.name}</AppLink>
              <span className="text-sm">
                {usd(file.cents)} funded {file.fundedOn}
                {file.days !== null && <span className="meta"> · {file.days} day{file.days === 1 ? "" : "s"} from application</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const COLUMNS = [
  "Status",
  "Submitted",
  "Approval rate",
  "Offer rate",
  "Funded rate",
  "Withdrawn",
  "Median days to decision",
  "Median days to funding",
  "Conditions per deal",
  "Decline reasons",
] as const;

// The lender scorecard: its components side by side, never a combined score (spec §9.3). The table scrolls inside its card on a narrow
// window, so the page does not.
export function LenderScorecard({ clientId, rows, period }: { clientId: number; rows: ReturnType<typeof scorecardRows>; period: string }) {
  return (
    <section id="lenders" aria-labelledby="lenders-heading" className="flex min-w-0 flex-col gap-3">
      <div>
        <h2 id="lenders-heading" className="section-title">Lenders</h2>
        <p className="meta">Submissions sent {period}. Rates count the submissions sent, withdrawn ones left out.</p>
      </div>
      {rows.length === 0 ? (
        <p className="card meta p-5">No lender to show yet.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Lender scorecard, submissions sent {period}</caption>
            <thead>
              <tr>
                <th scope="col">Lender</th>
                {COLUMNS.map((column) => (
                  <th key={column} scope="col">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.lenderId}>
                  <th scope="row">
                    <AppLink href={`/clients/${clientId}/funding/lenders/${r.lenderId}`} className="font-medium">{r.name}</AppLink>
                  </th>
                  {[r.status, r.submitted, r.approvalRate, r.offerRate, r.fundedRate, r.withdrawn, r.daysToDecision, r.daysToFunding, r.stipsPerDeal, r.declineReasons].map(
                    (value, i) => (
                      <td key={COLUMNS[i]}>{value}</td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function UpkeepList({ alerts }: { alerts: ReturnType<typeof upkeepAlerts> }) {
  return (
    <Panel id="upkeep" title="Upkeep">
      {alerts.length === 0 ? (
        <p className="meta">Nothing to follow up on.</p>
      ) : (
        <ul className="list-disc pl-5 text-sm">
          {alerts.map((alert, i) => (
            <li key={i}>{alert.text}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export type VaultBurst = { key: string; who: string; hour: string; opens: number };

// A burst row as words. A null user is the client's links; a user no longer on the team, or one with no email, reads "Former team member".
// The key is the user (or "link") and the hour, so two former members in the same hour stay two rows.
export function vaultBursts(bursts: { user_id: string | null; hour: string; opens: number }[], emails: Map<string, string>): VaultBurst[] {
  return bursts.map((b) => ({
    key: `${b.user_id ?? "link"}-${b.hour}`,
    who: vaultActor(b.user_id, emails),
    hour: b.hour,
    opens: b.opens,
  }));
}

// Owners and admins only (the page decides): who opened the vault more than 20 times in one hour, when and how many times. What was
// opened is never shown; vault_open_bursts does not return it. The full access log is a link away (Task 36, FR58).
export function VaultAlerts({ clientId, bursts, timeZone }: { clientId: number; bursts: VaultBurst[]; timeZone: string }) {
  return (
    <Panel id="vault-alerts" title="Vault alerts">
      <p className="meta">More than 20 vault opens by one team member, or through client links, in one hour, in the last 24 hours.</p>
      <AppLink href={`/clients/${clientId}/settings/vault-log`} className="w-fit text-sm">
        {ACCESS_WORDS.link}
      </AppLink>
      {bursts.length === 0 ? (
        <p className="text-sm">None.</p>
      ) : (
        <ul className="list-disc pl-5 text-sm">
          {bursts.map((b) => (
            <li key={b.key}>
              {b.who}: {formatCount(b.opens)} opens in the hour from {formatDateTime(b.hour, timeZone)}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
