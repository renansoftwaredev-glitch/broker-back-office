import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { DataList } from "@/components/ui/data-list";
import { formatCount, plural } from "@/lib/format";
import { FEES_COLLECTED_LABEL, FEES_COLLECTED_MEANING, type fundingTiles } from "@/lib/funding/hq";
import { usd } from "@/lib/proposals/figure";
import { vaultActor } from "@/lib/vault/files";

// The panels of a funding client's Funding HQ (Funding Task 29, spec §9.3; Task 98-3a), kept for a client whose plan has no lender hub
// (F1-9: with the hub the page is the route, src/components/funding/hq/*). Server components only: they render words, and no row they are
// given reaches the browser as data. Facts only: every figure says what it counts, and an empty one is named on a "Nothing yet" line.

export type MoneyFigures = {
  fees_invoiced_cents: number;
  fees_collected_cents: number;
  fees_outstanding_cents: number;
  commissions_expected_cents: number;
  commissions_received_cents: number;
  commissions_late: number;
  hasFees: boolean; // the client has at least one fee line
  hasCommissions: boolean;
};

// `meaning`: the figure's one line (G2), said under the figures
export type Cell = { label: string; period: string | null; value: string; empty: boolean; href: string; action: string; meaning?: string };

// The Numbers figures, in the order they take the four full-size tiles (Task 98-3a): what was funded, what is owed to the business (fees
// outstanding, commissions late), how the files move, then this month's flows. The flows (invoiced, collected, expected, received) count
// this month; outstanding and late are balances as of today. Funded volume and the median read the files' own figures (anyone on the
// client); the fee and commission figures come only when `money` is given, which the page loads only for holders of the money power (FR49).
// A figure that is 0, or has no rows behind it, is `empty`: it goes to the small "Nothing yet" line, never a big $0. A median of 0 days is
// a real figure (funded the day the file was made), so it reads "Same day". The commission figures are the lender hub's (plans spec §9.4).
// F1-9 fix round 1 M4 (EN719, ruled): funded dollars are money too, so without the money power (`money` null) the two funded tiles count the
// files funded (`files`) instead.
export function numberCells(
  clientId: number,
  tiles: ReturnType<typeof fundingTiles>,
  money: MoneyFigures | null,
  lenderHub: boolean,
  files: { month: number; year: number },
): Cell[] {
  const base = `/clients/${clientId}/funding`;
  // The only list the page has for these tiles is this year's funded files. Fee and commission figures can come from deals funded in earlier
  // years and the list shows no fees, so those tiles say what opens and that it does not itemize the figure.
  const funded = { href: `${base}#funded`, action: "Go to the files funded this year" };
  const notListed = { href: `${base}#funded`, action: "Go to the files funded this year; that list does not itemize this figure" };
  const cents = (label: string, period: string | null, value: number, has: boolean, to: typeof funded): Cell => ({ label, period, value: usd(value), empty: !has || value <= 0, ...to });
  const { complete, total } = tiles.completeDocs7d;
  const median = tiles.medianDaysToFund;
  const fileCells: Cell[] = [
    {
      label: "Complete documents within 7 days",
      period: "links made this month",
      value: `${complete} of ${total}`,
      empty: total === 0,
      href: `${base}#needs`,
      action: "Go to what needs you; that list does not show these links",
    },
    {
      label: "Median days from application to funded",
      period: "this year",
      value: median === null ? "" : median === 0 ? "Same day" : `${+median.toFixed(1)} day${median === 1 ? "" : "s"}`,
      empty: median === null,
      ...funded,
    },
  ];
  const count = (label: string, n: number): Cell => ({ label, period: null, value: plural(n, "file"), empty: n === 0, ...funded });
  if (money === null) return [count("Funded this month", files.month), count("Funded this year", files.year), ...fileCells];
  const fundedCells = [cents("Funded this month", null, tiles.fundedMonthCents, true, funded), cents("Funded this year", null, tiles.fundedYearCents, true, funded)];
  const hub = (cells: Cell[]) => (lenderHub ? cells : []);
  const late = money.hasCommissions && money.commissions_late > 0;
  return [
    ...fundedCells,
    cents("Fees outstanding", null, money.fees_outstanding_cents, money.hasFees, notListed),
    ...hub([{ label: "Commissions late", period: null, value: late ? formatCount(money.commissions_late) : "", empty: !late, ...notListed }]),
    ...fileCells,
    { ...cents(FEES_COLLECTED_LABEL, "this month", money.fees_collected_cents, money.hasFees, notListed), meaning: FEES_COLLECTED_MEANING }, // F2-A
    cents("Fees invoiced", "this month", money.fees_invoiced_cents, money.hasFees, notListed),
    ...hub([
      cents("Commissions expected", "due this month", money.commissions_expected_cents, money.hasCommissions, notListed),
      cents("Commissions received", "this month", money.commissions_received_cents, money.hasCommissions, notListed),
    ]),
  ];
}

const named = ({ label, period }: Cell) => `${label}${period ? `, ${period}` : ""}`;
const TILES = 4;

// At most four figures at full size, in one card split by hairlines (Task 98-3a, audit S8), each whole tile one link named by its figure
// and where it goes. The other figures that have a value follow on one small line, each a link; the empty ones are named on a "Nothing yet"
// line, so the page never shows a big $0.
export function FundingNumbers({ cells }: { cells: Cell[] }) {
  const shown = cells.filter((c) => !c.empty);
  const [tiles, also] = [shown.slice(0, TILES), shown.slice(TILES)];
  const nothing = cells.filter((c) => c.empty);
  const name = (c: Cell) => `${named(c)} ${c.value}. ${c.action}`;
  const meanings = cells.filter((c) => c.meaning);
  return (
    <section aria-label="Numbers" className="card overflow-hidden">
      {tiles.length > 0 && (
        <ul className={`grid grid-cols-2 gap-px bg-border ${tiles.length === 4 ? "xl:grid-cols-4" : tiles.length === 3 ? "lg:grid-cols-3" : ""}`}>
          {tiles.map((c) => (
            <li key={c.label} className="bg-card max-lg:odd:last:col-span-2">
              <Link data-slot="tile" href={c.href} aria-label={name(c)} className="flex h-full flex-col gap-1 p-4 hover:bg-surface-2 focus-visible:outline-offset-[-4px] md:p-5">
                <span className="meta flex items-start justify-between gap-2">
                  {named(c)}
                  <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
                </span>
                <span className="min-w-0 text-[1.375rem] leading-7 font-semibold tracking-[-0.02em] tabular-nums [overflow-wrap:anywhere] md:text-[1.75rem] md:leading-9">{c.value}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(also.length > 0 || nothing.length > 0 || meanings.length > 0) && (
        <div className={`meta flex flex-col gap-1 bg-card px-4 py-3 md:px-5 ${tiles.length > 0 ? "border-t" : ""}`}>
          {also.length > 0 && (
            <p>
              {"Also: "}
              {also.map((c, i) => (
                <span key={c.label}>
                  {i > 0 && " · "}
                  <Link href={c.href} aria-label={name(c)} className="text-foreground underline underline-offset-2 hover:no-underline">{`${named(c)}: ${c.value}`}</Link>
                </span>
              ))}
              .
            </p>
          )}
          {nothing.length > 0 && <p>{`Nothing yet: ${nothing.map(named).join(" · ")}.`}</p>}
          {meanings.map((c) => (
            <p key={c.label}>{`${c.label}: ${c.meaning}`}</p>
          ))}
        </div>
      )}
    </section>
  );
}

export type FundedFile = { id: number; name: string; cents: number; fundedOn: string; days: number | null };

// This year's funded files, newest first: the list the funded and money tiles open. The amount column only with the money power (F1-9 fix
// round 1 M4): absent, not blank, for everyone else.
export function FundedFiles({ clientId, files, money }: { clientId: number; files: FundedFile[]; money: boolean }) {
  return (
    <section id="funded" aria-labelledby="funded-heading" className="flex min-w-0 scroll-mt-6 flex-col gap-3">
      <h2 id="funded-heading" className="section-title">Funded this year</h2>
      {files.length === 0 ? (
        <p className="card meta px-5 py-4">No file funded this year yet.</p>
      ) : (
        <DataList
          caption="Files funded this year"
          rows={files}
          rowKey={(f) => f.id}
          columns={[
            { header: "File", phone: "title", cell: (f) => <Link href={`/clients/${clientId}/opportunities/${f.id}`} className="row-link">{f.name}</Link> },
            ...(money ? [{ header: "Funded", phone: "aside" as const, num: true, cell: (f: FundedFile) => usd(f.cents) }] : []),
            { header: "On", phone: "meta", cell: (f) => f.fundedOn },
            { header: "Days from application", phone: "meta", num: true, cell: (f) => (f.days === null ? "Not known" : plural(f.days, "day")), unit: "from application" },
          ]}
        />
      )}
    </section>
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
