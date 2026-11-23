import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { type FeeOwed, feesOwedRows, HQ_WORDS } from "@/components/funding/hq/words";
import { buttonVariants } from "@/components/ui/button";

// "Fees owed" (F2-A, funding F-2 spec §5.2 (g), §5.4): money-grant holders only (the page reads funding_fees_owed for them alone, so nobody
// else's page or payload carries a figure of it). Every fee from a funded file not paid yet, oldest due first: the business, the fee, due or
// late or not billed yet, the late fee so far, and its next action on the deal. It replaces "Fees to invoice from ..."; `id="fees-owed"` is
// where the needs-you card links. The CRM sends no bill (D3): staff bill in FastAppPros and record it on the deal.
export function FeesOwed({ clientId, fees }: { clientId: number; fees: FeeOwed[] }) {
  const rows = feesOwedRows(clientId, fees);
  return (
    <section id="fees-owed" aria-labelledby="hq-fees-owed" className="flex min-w-0 scroll-mt-6 flex-col gap-3 rounded-xl border bg-card p-6 shadow-xs max-md:p-4">
      <h2 id="hq-fees-owed" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">{HQ_WORDS.feesOwed}</h2>
      <p className="meta">{HQ_WORDS.feesOwedLead}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{HQ_WORDS.feesOwedEmpty}</p>
      ) : (
        <ul aria-label={HQ_WORDS.feesOwedCaption} className="flex flex-col divide-y">
          {rows.map((r) => {
            const late = r.when.startsWith("Late");
            return (
              <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 first:pt-0 max-sm:grid-cols-[minmax(0,1fr)]">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-semibold [overflow-wrap:anywhere]">{r.business}</span>
                    <span className="text-sm tabular-nums">{r.fee}</span>
                  </p>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                    <span className={cn("inline-flex items-center gap-1", late ? "font-semibold text-warning" : "text-muted-foreground")}>
                      {late && <CalendarClock aria-hidden="true" className="size-3.5 shrink-0" />}
                      {r.when}
                    </span>
                    {r.late && <span className="text-muted-foreground tabular-nums">{r.late}</span>}
                  </p>
                </div>
                <Link href={r.action.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-fit max-sm:w-full")}>
                  {r.action.label}
                  <span className="sr-only"> for {r.business}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {/* G2 (fix round 1, EN894, minor 10): the late fee so far's one line */}
      {rows.some((r) => r.late) && <p className="meta">{HQ_WORDS.lateMeaning}</p>}
    </section>
  );
}
