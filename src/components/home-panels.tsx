import { ArrowRight, ChevronRight, CircleAlert } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { OpenPaletteButton } from "@/components/command-palette";
import { formatCount } from "@/lib/format";

// Home's side cards (Task 96d, direction §3.2): Today, what is waiting on the user now, each line a link to where it is handled; and Where
// things are, one paragraph naming the menu's groups, shown with the Getting started card while a client is new.

type Line = { label: string; value: number; href: string; alert?: boolean };

export function TodayCard({ clientId, leads, tasks, deals, attention }: { clientId: number; leads: number; tasks: number; deals: number; attention: number }) {
  const base = `/clients/${clientId}`;
  const lines: Line[] = [
    { label: "New leads this week", value: leads, href: `${base}/contacts` },
    { label: "Your tasks due", value: tasks, href: `/tasks?client=${clientId}` },
    { label: "Deals waiting on you", value: deals, href: `${base}/pipelines?mine=1` }, // your open deals, the set counted here
    // the list's Needs attention view: the same rule as this count (EN205)
    { label: "Workflows needing attention", value: attention, href: `${base}/workflows?status=attention`, alert: attention > 0 },
  ];
  return (
    <section aria-labelledby="today-title" className="card flex flex-col px-5 pt-4 pb-2">
      <h2 id="today-title" className="section-title pb-1">Today</h2>
      <ul className="flex flex-col">
        {lines.map(({ label, value, href, alert }) => (
          <li key={label} className="border-t first:border-t-0">
            <Link
              href={href}
              className={cn("group -mx-2 flex min-h-11 items-center justify-between gap-3 rounded-md px-2 text-sm hover:bg-accent", alert && "text-warning")}
            >
              <span className="flex items-center gap-1.5">
                {alert && <CircleAlert aria-hidden="true" className="size-4 shrink-0" />}
                {label}
              </span>
              <span className="flex items-center gap-1">
                <span className={cn("font-semibold tabular-nums", !alert && "text-foreground")}>{formatCount(value)}</span>
                <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WhereThingsAre() {
  return (
    <section aria-labelledby="where-title" className="card flex flex-col gap-2 p-5">
      <h2 id="where-title" className="section-title">Where things are</h2>
      <p className="text-sm text-muted-foreground">
        People and deals are under Customers. Follow-up that runs on its own is in Workflows. Invoices and payment links are in Payments.
        Connections and your team are in Settings.
      </p>
      <OpenPaletteButton className="inline-flex w-fit items-center gap-1 rounded-sm text-sm font-medium underline underline-offset-4 hover:no-underline">
        Find anything
        <ArrowRight aria-hidden="true" className="size-3.5" />
      </OpenPaletteButton>
    </section>
  );
}
