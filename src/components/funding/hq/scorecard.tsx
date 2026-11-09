import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { FilterForm } from "@/components/filter-form";
import { HQ_WORDS, type ScoreRow } from "@/components/funding/hq/words";
import { TextField } from "@/components/text-field";
import { type DataColumn, DataList } from "@/components/ui/data-list";

/** The scorecard's columns; `money`: the read gave the money keys. Every column but the lender's name carries its words for the phone's line
 *  (DataList's `unit`), so no value stands bare there ("None late or short"; fix round 1 M5). */
export function scoreColumns(clientId: number, money: boolean): DataColumn<ScoreRow>[] {
  const base: DataColumn<ScoreRow>[] = [
    {
      header: "Lender",
      phone: "title",
      className: "md:min-w-56",
      cell: (r) => (
        <Link href={`/clients/${clientId}/funding/lenders/${r.lenderId}`} className="row-link">
          {r.name}
        </Link>
      ),
    },
    {
      header: "Approval rate",
      phone: "meta",
      cell: (r) => (
        <span className="inline-flex flex-col">
          <span className="inline-flex items-center gap-2">
            {r.rateOf !== null && (
              <span aria-hidden="true" className="h-1.5 w-14 overflow-hidden rounded-full bg-secondary">
                <span className="block h-full rounded-full bg-foreground" style={{ width: `${r.ratePercent}%` }} />
              </span>
            )}
            {r.rate}
          </span>
          {r.rateOf && <span className="text-xs font-normal text-muted-foreground">{r.rateOf}</span>}
        </span>
      ),
      unit: (r) => (r.rateOf ? "approved" : ""),
    },
    { header: "Days to decision", phone: "meta", wrapHeader: true, cell: (r) => r.days, unit: "to a decision" },
  ];
  const funded: DataColumn<ScoreRow> = money
    ? {
        header: "Funded",
        phone: "meta",
        num: true,
        cell: (r) => (
          <span className="inline-flex flex-col items-end">
            {r.money!.funded}
            <span className="text-xs font-normal text-muted-foreground">{r.funded}</span>
          </span>
        ),
        unit: "funded",
      }
    : { header: "Files funded", phone: "meta", wrapHeader: true, cell: (r) => r.funded, unit: "funded" };
  const moneyColumns: DataColumn<ScoreRow>[] = money
    ? [
        { header: "Commission promised", phone: "meta", num: true, wrapHeader: true, cell: (r) => r.money!.promised, unit: "promised" },
        { header: "Paid", phone: "meta", num: true, cell: (r) => r.money!.paid, unit: "paid" },
        {
          header: "Late or short",
          phone: "meta",
          num: true,
          wrapHeader: true,
          unit: (r) => (r.money!.lateOrShort.length === 0 ? "late or short" : ""), // "$2,400 late" says it itself
          cell: (r) =>
            r.money!.lateOrShort.length === 0 ? (
              "None"
            ) : (
              <span className="inline-flex flex-col items-end">
                {r.money!.lateOrShort.map((n) => (
                  <span key={n.text} className={cn(n.late && "font-semibold text-warning")}>{n.text}</span>
                ))}
              </span>
            ),
        },
        { header: "Clawbacks", phone: "meta", num: true, cell: (r) => r.money!.clawbacks, unit: "clawed back" },
      ]
    : [];
  return [...base, funded, ...moneyColumns];
}

// "Lender scorecard" (Task F1-9, funding spec §17.2 item 6) with its period (default Jan 1 to today on the client's calendar): per lender,
// the approval rate with its counts, the median days to a decision and the files funded, never a combined score [S3 §9.3]. The money columns
// (funded dollars, commission promised, paid, late or short, clawbacks) only when the read gave them, which funding_scorecard does for
// money-grant holders only: absent, not blank, for everyone else. The period is a GET form (FilterForm: the address keeps it, the chosen
// processor rides along). `join`: "Next lender to join" under the table (§17.2 item 7).
export function Scorecard({ clientId, rows, period, from, to, asked, refused, owner, join }: {
  clientId: number;
  rows: ScoreRow[];
  period: string; // "Jan 1 – Nov 9, 2026"
  from: string;
  to: string;
  asked: boolean; // the address names a period
  refused: boolean;
  owner: string | null;
  join: ReactNode;
}) {
  const money = rows.some((r) => r.money !== undefined);
  return (
    <section aria-labelledby="hq-scorecard" className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-6 shadow-xs max-md:p-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="hq-scorecard" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">{HQ_WORDS.scorecard}</h2>
          <p className="meta">
            {HQ_WORDS.scorecardLead} <span className="font-medium text-foreground">{period}</span>.
          </p>
        </div>
        <FilterForm
          action={`/clients/${clientId}/funding`}
          label="Scorecard period"
          filtered={asked}
          result={refused ? HQ_WORDS.periodRefused : ""}
        >
          {owner && <input type="hidden" name="owner" value={owner} />}
          <TextField label={HQ_WORDS.from} id="from" type="date" defaultValue={refused ? "" : from} />
          <TextField label={HQ_WORDS.to} id="to" type="date" defaultValue={refused ? "" : to} />
        </FilterForm>
      </div>
      {rows.length === 0 ? (
        <p className="meta">{HQ_WORDS.noLenders}</p>
      ) : (
        <DataList bare caption={`${HQ_WORDS.scorecard}, submissions sent ${period}`} rows={rows} rowKey={(r) => r.lenderId} columns={scoreColumns(clientId, money)} />
      )}
      {!money && rows.length > 0 && <p className="meta">{HQ_WORDS.moneyHidden}</p>}
      {join}
    </section>
  );
}
