import {
  AlarmClock, CalendarClock, CircleCheck, CreditCard, FileClock, Hourglass, Landmark, type LucideIcon, RefreshCwOff, TrendingDown, Workflow,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import type { AttentionItem, AttentionKind, AttentionTone } from "@/lib/hq/attention";
import { cn } from "cn";

// "Needs you" (Task 98-1c, audit S9): one line per thing waiting on a person, each with an icon tile by kind, whose it is, what it is in one
// sentence and one button to the place that fixes it. Colour is never the only signal: every line says what it is in words. Shared so
// Funding HQ and Home can show their own lines the same way later.
const ICONS: Record<AttentionKind, LucideIcon> = {
  payment_problem: CreditCard,
  workflow_failing: Workflow,
  sync_failed: RefreshCwOff,
  deadline: Landmark,
  funding_stuck: FileClock,
  overdue_work: AlarmClock,
  onboarding_slow: Hourglass,
  no_leads: TrendingDown,
  renewal_due: CalendarClock,
};
const TONES: Record<AttentionTone, string> = {
  danger: "bg-destructive-soft text-destructive",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
};

export function AttentionList({ id, title, items, aside, empty }: { id: string; title: string; items: AttentionItem[]; aside?: ReactNode; empty: string }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={`${id}-heading`} className="section-title">
          {title}
          {items.length > 0 && <span className="ml-1.5 font-sans text-sm font-medium text-muted-foreground">{items.length}</span>}
        </h2>
        {aside}
      </div>
      {items.length === 0 ? (
        <p className="card flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground">
          <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
          {empty}
        </p>
      ) : (
        <ul className="card divide-y">
          {items.map((item) => {
            const Icon = ICONS[item.kind];
            return (
              <li key={item.key} className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2.5 px-4 py-3 md:grid-cols-[2.25rem_minmax(0,1fr)_auto] md:px-5">
                <span aria-hidden="true" className={cn("flex size-9 items-center justify-center self-start rounded-md md:self-center", TONES[item.tone])}>
                  <Icon className="size-4" />
                </span>
                <span className="flex min-w-0 flex-col">
                  {item.who && <span className="text-xs leading-4 font-semibold tracking-[0.02em] text-muted-foreground [overflow-wrap:anywhere]">{item.who}</span>}
                  <span className="text-[0.9375rem] leading-5 font-semibold [overflow-wrap:anywhere]">{item.title}</span>
                  <span className="meta">{item.sentence}</span>
                </span>
                <Link
                  href={item.action.href}
                  aria-label={`${item.action.label}: ${item.who ? `${item.who}, ` : ""}${item.title}`}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "col-start-2 justify-self-start md:col-start-3 md:justify-self-end")}
                >
                  {item.action.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
