import {
  AlarmClock, CalendarClock, ChevronDown, CircleCheck, CreditCard, FileClock, Handshake, Hourglass, Landmark, type LucideIcon, RefreshCwOff, ShieldAlert, TrendingDown,
  Workflow,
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
  upkeep: Handshake,
  vault_alert: ShieldAlert,
};
const TONES: Record<AttentionTone, string> = {
  danger: "bg-destructive-soft text-destructive",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
};

/** A line: an AttentionItem, or one whose own `controls` (buttons that act in place, such as a state deadline's) take the link's place.
 *  `note`: more after the sentence (a deadline's official source). */
export type AttentionLine = Omit<AttentionItem, "action"> & { action: AttentionItem["action"] | null; controls?: ReactNode; note?: ReactNode };

// `limit` (review I-3): the first lines in their order, the rest behind a native "Show N more" in the same card; the heading counts them all.
// Funding HQ (Task 98-3a): `anchor` is the section's id (the place other pages link to), `status` a status line under the heading, `footer`
// what follows the card (deadlines marked as not applying); the heading takes focus when an action makes its own line go.
export function AttentionList({ id, title, items, aside, empty, limit = Infinity, anchor, status, footer }: {
  id: string;
  title: string;
  items: AttentionLine[];
  aside?: ReactNode;
  empty: string;
  limit?: number;
  anchor?: string;
  status?: ReactNode;
  footer?: ReactNode;
}) {
  const [first, rest] = [items.slice(0, limit), items.slice(limit)];
  return (
    <section id={anchor} aria-labelledby={`${id}-heading`} className="flex scroll-mt-6 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={`${id}-heading`} tabIndex={-1} className="section-title">
          {title}
          {items.length > 0 && <span className="ml-1.5 font-sans text-sm font-medium text-muted-foreground">{items.length}</span>}
        </h2>
        {aside}
      </div>
      {status}
      {items.length === 0 ? (
        <p className="card flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground">
          <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
          {empty}
        </p>
      ) : (
        <div className="card">
          <ul className="divide-y">{first.map((item) => <Line key={item.key} item={item} />)}</ul>
          {rest.length > 0 && (
            <details className="group border-t">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-4 text-sm font-medium md:px-5 [&::-webkit-details-marker]:hidden">
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                <span className="group-open:hidden">{`Show ${rest.length} more`}</span>
                <span className="hidden group-open:inline">Show fewer</span>
              </summary>
              <ul className="divide-y border-t">{rest.map((item) => <Line key={item.key} item={item} />)}</ul>
            </details>
          )}
        </div>
      )}
      {footer}
    </section>
  );
}

function Line({ item }: { item: AttentionLine }) {
  const Icon = ICONS[item.kind];
  return (
    <li className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2.5 px-4 py-3 md:grid-cols-[2.25rem_minmax(0,1fr)_auto] md:px-5">
      <span aria-hidden="true" className={cn("flex size-9 items-center justify-center self-start rounded-md md:self-center", TONES[item.tone])}>
        <Icon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col">
        {item.who && <span className="text-xs leading-4 font-semibold tracking-[0.02em] text-muted-foreground [overflow-wrap:anywhere]">{item.who}</span>}
        <span className="text-[0.9375rem] leading-5 font-semibold [overflow-wrap:anywhere]">{item.title}</span>
        <span className="meta">
          {item.sentence}
          {item.note && <> {item.note}</>}
        </span>
      </span>
      {item.controls ? (
        <div className="col-start-2 justify-self-start md:col-start-3 md:justify-self-end">{item.controls}</div>
      ) : (
        item.action && (
          <Link
            href={item.action.href}
            aria-label={`${item.action.label}: ${item.who ? `${item.who}, ` : ""}${item.title}`}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "col-start-2 justify-self-start max-md:h-11 md:col-start-3 md:justify-self-end")}
          >
            {item.action.label}
          </Link>
        )
      )}
    </li>
  );
}
