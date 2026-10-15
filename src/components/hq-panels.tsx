import { AlarmClock, ArrowUpRight, CalendarClock, CircleCheck, CreditCard, FileClock, Hourglass, type LucideIcon, RefreshCwOff, TrendingDown, Workflow } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { StatusBadge } from "@/components/status-badge";
import { type ChipTone, chipClass } from "@/components/ui/chip";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { dayWords, formatCount, formatMoneyShort, plural } from "@/lib/format";
import { FLAG_LABELS, type FlagKey } from "@/lib/hq/flags";
import { ATTENTION_ORDER } from "@/lib/hq/attention";
import type { HqListClient, HqTiles } from "@/lib/hq/summary";

type Cell = { label: string; value: number; shown: string; zero: string; sub: string | null; href: string; action: string };

// At most four numbers in one card split by hairlines (Task 98-1c, audit S8), each with a line under it. A number that is 0 shows its
// sentence at meta size instead ("Nothing won yet this month"), so no tile is a big $0. Each whole cell is a link, named by what it shows
// and where it goes. Owners and admins: revenue, won, new leads, renewals. Staff (no money): won, new leads, clients needing attention.
export function HqNumbers({ tiles, money, clients }: { tiles: HqTiles; money: boolean; clients: HqListClient[] }) {
  const renewing = clients.filter((c) => c.flags.includes("renewal_due") && c.term_ends_on).sort((a, b) => a.term_ends_on!.localeCompare(b.term_ends_on!));
  const billed = clients.filter((c) => c.billing_status === "active" || c.billing_status === "past_due").length;
  const withLeads = clients.filter((c) => c.leads_week > 0).length;
  const won: Cell = {
    label: "Won for clients this month",
    value: tiles.wonCents,
    shown: formatMoneyShort(tiles.wonCents),
    zero: "Nothing won yet this month",
    // the clients' revenue (Task 24): everyone sees it, summed over the clients whose payments they read (EN10)
    sub: tiles.collectedCents > 0 ? `${formatMoneyShort(tiles.collectedCents)} collected so far` : "Nothing collected yet",
    href: "/hq#clients",
    action: "See won value by client",
  };
  const leads: Cell = {
    label: "New leads this week",
    value: tiles.newLeads,
    shown: formatCount(tiles.newLeads),
    zero: "No new leads yet this week",
    sub: `Across ${plural(withLeads, "client")}`,
    href: "/hq#clients",
    action: "See new leads by client",
  };
  const cells: Cell[] =
    money && tiles.mrrCents !== null && tiles.renewals !== null
      ? [
          {
            label: "Monthly recurring revenue",
            value: tiles.mrrCents,
            shown: formatMoneyShort(tiles.mrrCents),
            zero: "No billed clients yet",
            sub: plural(billed, "billed client"),
            href: "/hq?show=billed#clients",
            action: "Show billed clients",
          },
          won,
          leads,
          {
            label: "Renewals in the next 30 days",
            value: tiles.renewals,
            shown: formatCount(tiles.renewals),
            zero: "None in the next 30 days",
            sub: renewing[0] ? `${renewing[0].name}, ${dayWords(renewing[0].term_ends_on!).replace(/, \d{4}$/, "")}${renewing.length > 1 ? ` and ${renewing.length - 1} more` : ""}` : null,
            href: "/hq?show=renewals#clients",
            action: "Show renewals",
          },
        ]
      : [
          won,
          leads,
          {
            label: "Clients needing attention",
            value: tiles.attention,
            shown: formatCount(tiles.attention),
            zero: "Every client is fine",
            sub: "Each one is in Needs you",
            href: "/hq?show=attention#clients",
            action: "Show clients needing attention",
          },
        ];
  return (
    <section aria-label="Agency numbers" className="card overflow-hidden">
      <ul className={`grid grid-cols-2 gap-px bg-border ${cells.length === 4 ? "xl:grid-cols-4" : "lg:grid-cols-3"}`}>
        {cells.map(({ label, value, shown, zero, sub, href, action }) => (
          <li key={label} className="bg-card max-lg:odd:last:col-span-2">
            <Link
              href={href}
              aria-label={`${label} ${value === 0 ? zero : shown}. ${action}`}
              className="flex h-full flex-col gap-1 p-4 hover:bg-surface-2 focus-visible:outline-offset-[-4px] md:p-5"
            >
              <span className="meta flex items-start justify-between gap-2">
                {label}
                <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
              </span>
              {value === 0 ? (
                <span className="mt-1 text-[0.9375rem] font-medium">{zero}</span>
              ) : (
                <>
                  <span className="min-w-0 text-[1.375rem] leading-7 font-semibold tracking-[-0.02em] tabular-nums [overflow-wrap:anywhere] md:text-[1.75rem] md:leading-9">{shown}</span>
                  {sub && <span className="meta">{sub}</span>}
                </>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Every flag is a chip with an icon and words, never colour alone. Typed by FlagKey, so a new flag cannot ship without an icon and a tone.
const FLAGS: Record<FlagKey, { Icon: LucideIcon; tone: ChipTone }> = {
  no_leads: { Icon: TrendingDown, tone: "warning" },
  overdue_work: { Icon: AlarmClock, tone: "warning" },
  sync_failed: { Icon: RefreshCwOff, tone: "danger" },
  funding_stuck: { Icon: FileClock, tone: "warning" },
  workflow_failing: { Icon: Workflow, tone: "danger" },
  payment_problem: { Icon: CreditCard, tone: "danger" },
  renewal_due: { Icon: CalendarClock, tone: "info" },
  onboarding_slow: { Icon: Hourglass, tone: "warning" },
};

// "Workflow failing" links to the client's workflow list, whose banner names every reason the flag counts, with where to act (EN61).
export function FlagList({ flags, clientId }: { flags: FlagKey[]; clientId: number }) {
  if (flags.length === 0)
    return (
      <span className="inline-flex items-center gap-1 text-sm font-normal text-muted-foreground">
        <CircleCheck aria-hidden="true" className="size-3.5 shrink-0" />
        All good
      </span>
    );
  return (
    <ul className="flex flex-wrap gap-1">
      {/* in the Needs you order (review M-2), so a row reads like its lines above */}
      {[...flags].sort((a, b) => ATTENTION_ORDER.indexOf(a) - ATTENTION_ORDER.indexOf(b)).map((flag) => {
        const { Icon, tone } = FLAGS[flag];
        const words = (
          <>
            <Icon aria-hidden="true" />
            {FLAG_LABELS[flag]}
          </>
        );
        return (
          <li key={flag} className="flex">
            {flag === "workflow_failing" ? (
              <Link href={`/clients/${clientId}/workflows`} className={`${chipClass(tone)} hover:underline`}>{words}</Link>
            ) : (
              <span className={chipClass(tone)}>{words}</span>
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

// One row per client (Task 98-1c): the client with its pack in one cell, billing as a chip, the numbers, and what it needs as chips. A
// table on a wide screen, stacked rows on a phone (DataList). The billing columns are for owners and admins; a client with no billing record
// links to the tab that makes one.
export function HqTable({ clients, money }: { clients: HqListClient[]; money: boolean }) {
  const columns: DataColumn<HqListClient>[] = [
    {
      header: "Client",
      phone: "title",
      cell: (client) => (
        <span className="flex flex-col">
          <Link href={`/clients/${client.client_id}`} className="w-fit rounded-sm font-semibold hover:underline md:whitespace-nowrap">{client.name}</Link>
          <span className="meta md:whitespace-nowrap">{client.pack ?? "No pack"}</span>
        </span>
      ),
    },
    ...(money
      ? ([
          {
            header: "Billing",
            phone: "aside",
            cell: (client) =>
              !client.billable ? (
                // Another agency, where the viewer is staff: the database sends no billing columns, so "no record" would be a guess.
                <NotShown />
              ) : client.billing_status ? (
                <StatusBadge status={client.billing_status} />
              ) : (
                <AppLink href={`/clients/${client.client_id}/settings/billing`} className="text-sm whitespace-nowrap">No billing record</AppLink>
              ),
          },
          {
            header: "Monthly fee",
            phone: "hide",
            num: true,
            cell: (client) => (!client.billable ? <NotShown /> : client.monthly_fee_cents === null ? "None" : formatMoneyShort(client.monthly_fee_cents)),
          },
        ] satisfies DataColumn<HqListClient>[])
      : []),
    { header: "New leads (7 days)", phone: "meta", num: true, unit: (client) => (client.leads_7d === 1 ? "lead" : "leads"), cell: (client) => formatCount(client.leads_7d) },
    { header: "Open deals", phone: "meta", num: true, unit: "open", cell: (client) => formatMoneyShort(client.open_value_cents) },
    { header: "Won this month", phone: "meta", num: true, unit: "won", cell: (client) => formatMoneyShort(client.won_month_cents) },
    { header: "Needs", phone: "below", cell: (client) => <FlagList flags={client.flags} clientId={client.client_id} /> },
  ];
  return <DataList caption="Clients" rows={clients} rowKey={(client) => client.client_id} columns={columns} />;
}
