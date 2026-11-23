import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { WatchButton } from "@/components/funding/watch-form";
import { WATCH_WORDS, type WatchRow, watchRows } from "@/lib/funding/watch";

// "Closed files we are watching" (funding F-2 spec §8.3, §8.4, F2-E): every open 120-day watch, soonest end first, one line each: the
// business, the lenders it went to and until when, the next check, and Record what you found. Every member sees it (no money in it); the
// dialog's fee choice is the money grant's. `id="watches"` is where the needs-you card links.
export function Watches({ clientId, watches, today, money }: { clientId: number; watches: WatchRow[]; today: string; money: boolean }) {
  const rows = watchRows(clientId, watches, today);
  return (
    <section id="watches" aria-labelledby="hq-watches" className="flex min-w-0 scroll-mt-6 flex-col gap-3 rounded-xl border bg-card p-6 shadow-xs max-md:p-4">
      <h2 id="hq-watches" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">{WATCH_WORDS.title}</h2>
      <p className="meta max-w-[62ch]">{WATCH_WORDS.lead}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{WATCH_WORDS.empty}</p>
      ) : (
        <ul aria-label={WATCH_WORDS.caption} className="flex flex-col divide-y">
          {rows.map((r) => (
            <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 first:pt-0 max-sm:grid-cols-[minmax(0,1fr)]">
              <div className="flex min-w-0 flex-col gap-0.5">
                <Link href={r.href} className="inline-flex min-h-6 w-fit items-center font-semibold [overflow-wrap:anywhere] hover:underline hover:underline-offset-4">
                  {r.business}
                </Link>
                <p className="text-sm [overflow-wrap:anywhere]">{r.sent}</p>
                <p className={cn("inline-flex items-center gap-1 text-sm", r.due ? "font-semibold text-warning" : "text-muted-foreground")}>
                  {r.due && <CalendarClock aria-hidden="true" className="size-3.5 shrink-0" />}
                  {r.check}
                </p>
              </div>
              <WatchButton watch={r.watch} today={today} money={money} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
