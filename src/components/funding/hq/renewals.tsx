import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { HQ_WORDS, olderLine, renewalWhen } from "@/components/funding/hq/words";
import type { HqRoute } from "@/lib/funding/hq";
import { hqPaidDown } from "@/lib/funding/renewals";

// "Renewals coming due" (Task F1-9, funding spec §17.2 item 5): the route's renewal checks (from 90 days back to 30 ahead [A], F1-2c's
// window, soonest first), each the business, when its check is or was due and the lender that funded it, and "and N older" for the checks
// the route counts but does not list. `id="renewals"` is where the needs-you summary card links (C437). F2-F (F-2 spec §10.2): a file leaves
// the list once a renewal deal names it or its own funding is paid off (the route leaves it out), and each row says how far it is paid down.
export function Renewals({ clientId, route }: { clientId: number; route: HqRoute }) {
  const { renewals, renewals_older: older } = route.needs;
  const more = olderLine(older);
  const moreLine = more && `${more.charAt(0).toUpperCase()}${more.slice(1)}.`; // "And 4 older checks, more than 90 days past due."
  return (
    <section id="renewals" aria-labelledby="hq-renewals" className="flex min-w-0 scroll-mt-6 flex-col gap-3 rounded-xl border bg-card p-6 shadow-xs max-md:p-4">
      <h2 id="hq-renewals" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">{HQ_WORDS.renewals}</h2>
      <p className="meta">{HQ_WORDS.renewalsLead}</p>
      {renewals.length === 0 ? (
        <p className="text-sm text-muted-foreground">{HQ_WORDS.renewalsEmpty}</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {renewals.map((r) => {
            const past = r.check_on < route.today;
            return (
              <li key={r.opportunity_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-0.5 py-3 first:pt-0">
                <Link href={`/clients/${clientId}/opportunities/${r.opportunity_id}`} className="inline-flex min-h-6 items-center font-semibold [overflow-wrap:anywhere] hover:underline hover:underline-offset-4">
                  {r.name}
                </Link>
                <span className={cn("inline-flex items-center gap-1 text-sm", past ? "font-semibold text-warning" : "text-muted-foreground")}>
                  {past && <CalendarClock aria-hidden="true" className="size-3.5 shrink-0" />}
                  {renewalWhen(r.check_on, route.today)}
                </span>
                <span className="meta col-span-2">{[r.lender ? `Funded with ${r.lender}` : "Lender not on record", hqPaidDown(r)].filter(Boolean).join(" · ")}</span>
              </li>
            );
          })}
        </ul>
      )}
      {moreLine && <p className="meta">{moreLine}</p>}
    </section>
  );
}
