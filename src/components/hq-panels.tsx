import { AlarmClock, ArrowUpRight, CalendarClock, CreditCard, FileClock, Hourglass, type LucideIcon, RefreshCwOff, TrendingDown, Workflow } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { StatusBadge } from "@/components/status-badge";
import { formatCount, formatMoney } from "@/lib/format";
import { FLAG_LABELS, type FlagKey } from "@/lib/hq/flags";
import type { HqListClient, HqTiles } from "@/lib/hq/summary";
import { statusLabel } from "@/lib/sync/describe";

type Cell = { label: string; value: string; href: string; action: string };

// One card split by hairlines into cells, as the dashboard's key numbers are. Each whole cell is a link, named by what it shows and where it goes.
// The money cells (revenue, renewals) are for owners and admins; staff get the other four.
export function HqNumbers({ tiles, money }: { tiles: HqTiles; money: boolean }) {
  const { mrrCents, renewals } = tiles;
  const cells: Cell[] = [
    ...(money && mrrCents !== null
      ? [{ label: "Monthly recurring revenue", value: formatMoney(mrrCents), href: "/hq?show=billed#clients", action: "Show billed clients" }]
      : []),
    ...(money && renewals !== null
      ? [{ label: "Renewals in the next 30 days", value: formatCount(renewals), href: "/hq?show=renewals#clients", action: "Show renewals" }]
      : []),
    { label: "Clients needing attention", value: formatCount(tiles.attention), href: "/hq?show=attention#clients", action: "Show clients needing attention" },
    { label: "Won for clients this month", value: formatMoney(tiles.wonCents), href: "/hq#clients", action: "See won value by client" },
    // the clients' revenue, like Won for clients (Task 24): everyone sees it, summed over the clients whose payments they read (EN10)
    { label: "Collected for clients this month", value: formatMoney(tiles.collectedCents), href: "/hq#clients", action: "See the clients" },
    { label: "New leads this week", value: formatCount(tiles.newLeads), href: "/hq#clients", action: "See new leads by client" },
  ];
  return (
    <section aria-label="Agency numbers" className="card overflow-hidden">
      {/* Two columns from 640 px (an odd last cell takes the whole row, so no empty slot shows the hairline colour); from 1280 px the four
          staff cells on one row, the owner's six on two rows of three. */}
      <ul className={`grid gap-px bg-border sm:grid-cols-2 ${cells.length === 4 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
        {cells.map(({ label, value, href, action }) => (
          <li key={label} className="bg-card sm:max-xl:odd:last:col-span-2">
            <Link
              href={href}
              aria-label={`${label} ${value}. ${action}`}
              className="flex h-full flex-col gap-1 p-5 hover:bg-accent focus-visible:outline-offset-[-4px]"
            >
              <span className="meta flex items-start justify-between gap-2">
                {label}
                <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
              </span>
              <span className="min-w-0 text-2xl leading-none font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">{value}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Every flag is a word and an icon, never colour alone. Typed by FlagKey, so a new flag cannot ship without an icon.
const FLAG_ICONS: Record<FlagKey, LucideIcon> = {
  no_leads: TrendingDown,
  overdue_work: AlarmClock,
  sync_failed: RefreshCwOff,
  funding_stuck: FileClock,
  workflow_failing: Workflow,
  payment_problem: CreditCard,
  renewal_due: CalendarClock,
  onboarding_slow: Hourglass,
};

// "Workflow failing" links to the client's workflow list, whose banner names every reason the flag counts, with where to act (EN61).
export function FlagList({ flags, clientId }: { flags: FlagKey[]; clientId: number }) {
  if (flags.length === 0) return <span className="text-muted-foreground">None</span>;
  return (
    <ul className="flex flex-col gap-1">
      {flags.map((flag) => {
        const Icon = FLAG_ICONS[flag];
        const words = (
          <>
            <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            {FLAG_LABELS[flag]}
          </>
        );
        return (
          <li key={flag} className="flex items-center gap-1.5 whitespace-nowrap">
            {flag === "workflow_failing" ? (
              <AppLink href={`/clients/${clientId}/workflows`} className="inline-flex min-h-6 items-center gap-1.5">{words}</AppLink>
            ) : (
              words
            )}
          </li>
        );
      })}
    </ul>
  );
}

const NotShown = () => (
  <>
    <span aria-hidden="true">—</span>
    <span className="sr-only">Not shown</span>
  </>
);

// One row per client. The billing columns are for owners and admins; a client with no billing record links to the tab that makes one.
// The table scrolls sideways inside its card when a narrow window is too small for the columns.
export function HqTable({ clients, money }: { clients: HqListClient[]; money: boolean }) {
  return (
    <div className="card overflow-x-auto">
      <table className="data-table">
        <caption className="sr-only">Clients</caption>
        <thead>
          <tr>
            <th scope="col">Client</th>
            <th scope="col">Pack</th>
            {money && (
              <>
                <th scope="col">Billing</th>
                <th scope="col" className="num">Monthly fee</th>
              </>
            )}
            <th scope="col" className="num">New leads (7 days)</th>
            <th scope="col" className="num">Open pipeline</th>
            <th scope="col" className="num">Won this month</th>
            <th scope="col" className="num">Overdue tasks</th>
            <th scope="col">Last sync</th>
            <th scope="col">Flags</th>
          </tr>
        </thead>
        <tbody>
          {clients.map((client) => (
            <tr key={client.client_id}>
              <th scope="row">
                <AppLink href={`/clients/${client.client_id}`} className="font-medium">{client.name}</AppLink>
              </th>
              <td>{client.pack ?? "None"}</td>
              {money &&
                (client.billable ? (
                  <>
                    <td>
                      {client.billing_status ? (
                        <StatusBadge status={client.billing_status} />
                      ) : (
                        <AppLink href={`/clients/${client.client_id}/settings/billing`}>No billing record</AppLink>
                      )}
                    </td>
                    <td className="num">{client.monthly_fee_cents === null ? "None" : formatMoney(client.monthly_fee_cents)}</td>
                  </>
                ) : (
                  // Another agency, where the viewer is staff: the database sends no billing columns, so "no record" would be a guess.
                  <>
                    <td><NotShown /></td>
                    <td className="num"><NotShown /></td>
                  </>
                ))}
              <td className="num">{formatCount(client.leads_7d)}</td>
              <td className="num">{formatMoney(client.open_value_cents)}</td>
              <td className="num">{formatMoney(client.won_month_cents)}</td>
              <td className="num">{formatCount(client.overdue_tasks)}</td>
              <td>{client.last_sync_status ? statusLabel(client.last_sync_status) : "Never"}</td>
              <td><FlagList flags={client.flags} clientId={client.client_id} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
