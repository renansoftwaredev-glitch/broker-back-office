import { cn } from "cn";
import { HQ_WORDS, type LedgerRow } from "@/components/funding/hq/words";
import { DataList } from "@/components/ui/data-list";
import { plural } from "@/lib/format";

// "Commissions, promised and paid" (Task F1-9, funding spec §17.2 item 4): money-grant holders only (the page reads funding_hq_money only
// for them, so nobody else's page or payload carries a figure of it). One row a month by when the files funded: the funded amount; the
// promised bar over the paid bar on one scale, drawn only (every figure is in its own column beside them); promised and paid in words,
// with what is an estimate, not stated, late, clawed back or not due. Under the table, the fees still to invoice. A table on a wide
// screen and stacked rows on a phone (DataList).
export function Commissions({ rows, fees }: { rows: LedgerRow[]; fees: string }) {
  return (
    <section aria-labelledby="hq-money" className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-6 shadow-xs max-md:p-4">
      <h2 id="hq-money" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">{HQ_WORDS.money}</h2>
      <p className="meta">{HQ_WORDS.moneyLead}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{HQ_WORDS.moneyNone}</p>
      ) : (
        <DataList
          bare
          caption={HQ_WORDS.moneyCaption}
          rows={rows}
          rowKey={(r) => r.month}
          columns={[
            {
              header: "Month",
              phone: "title",
              cell: (r) => (
                <span className="flex flex-col">
                  {r.label}
                  {r.note && <span className="text-xs font-normal text-muted-foreground">{r.note}</span>}
                </span>
              ),
            },
            {
              header: "Funded",
              phone: "aside",
              num: true,
              cell: (r) => (
                <span className="flex flex-col items-end">
                  {r.funded}
                  <span className="text-xs text-muted-foreground">{plural(r.files, "file")}</span>
                </span>
              ),
            },
            {
              header: <span className="sr-only">Promised and paid, drawn</span>,
              phone: "below",
              className: "w-[30%] min-w-28",
              cell: (r) => (
                <span aria-hidden="true" className="flex flex-col gap-1 py-1">
                  <span className="h-1.5 rounded-full bg-flow-line" style={{ width: `${r.bars.promised}%` }} />
                  <span className="h-1.5 rounded-full bg-success" style={{ width: `${r.bars.paid}%` }} />
                </span>
              ),
            },
            { header: HQ_WORDS.promised, phone: "meta", num: true, unit: "promised", cell: (r) => <Figure value={r.promised} notes={r.promisedNotes.map((text) => ({ text, late: false }))} /> },
            { header: HQ_WORDS.paid, phone: "meta", num: true, unit: "paid", cell: (r) => <Figure value={r.paid} notes={r.paidNotes} /> },
          ]}
        />
      )}
      <p className="meta flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="h-1.5 w-4 rounded-full bg-flow-line" />
          {HQ_WORDS.promised}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="h-1.5 w-4 rounded-full bg-success" />
          {HQ_WORDS.paid}
        </span>
        <span className="font-medium text-foreground">{fees}</span>
      </p>
    </section>
  );
}

function Figure({ value, notes }: { value: string; notes: { text: string; late: boolean }[] }) {
  return (
    <span className="inline-flex flex-col items-end md:items-end">
      {value}
      {notes.map((n) => (
        <span key={n.text} className={cn("text-xs", n.late ? "font-semibold text-warning" : "font-normal text-muted-foreground")}>
          {n.text}
        </span>
      ))}
    </span>
  );
}
