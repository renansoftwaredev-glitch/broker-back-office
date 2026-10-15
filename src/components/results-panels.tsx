import { ArrowUpRight, CalendarCheck, CircleCheck, Info, type LucideIcon, Mail, MessageCircleReply, PhoneMissed, Send, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { AppLink } from "@/components/app-link";
import { ResultsEmailToggle } from "@/components/results-email-toggle";
import { buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { formatCount, formatDateTime, formatMoney } from "@/lib/format";
import { timeGivenBack, timeWords } from "@/lib/results/minutes";
import type { EmailStatus } from "@/lib/results/load";
import { cityOf } from "@/lib/time";
import { reasonText } from "@/lib/automation/describe";
import { addMonths, bySize, change, DONE_LINES, type MonthResults, monthName, monthWords, sourceLabel } from "@/lib/results/month";

// The Results page's parts (engine Task 91, EN224; mock design/mock-results*.html). Every number is the database's (results_month) or
// the [A] estimate of time given back, which says so. Each number links to the list behind it where the app has one; money lines exist only
// for members with the money power (EN10), the database leaves them null for anyone else.

export type ResultLinks = {
  leads: (source?: string | null) => string; // the contacts that came in as leads in the month (one source's, when given)
  payments: string; // the month's payments on the Payments page
  funding: string; // Funding HQ
};

// EN227 (d): owners read "Estimate", with How we count beside it; the [A] notation stays in the code and the ledger
const Estimate = () => <Chip tone="brand" className="font-sans tracking-normal">Estimate</Chip>; // Geist, also inside a Petrona title

type Cell = { label: string; value: string; context: ReactNode; context_text: string; href?: string; action?: string; extra?: ReactNode };

/** The month in numbers: one card split by hairlines (the dashboard's Key numbers), each cell a link to its list when it has one. */
export function ResultsBand({ results: r, before: b, month, links }: { results: MonthResults; before: MonthResults; month: string; links: ResultLinks }) {
  const was = monthName(addMonths(month, -1));
  const vs = (now: number, then: number, words = formatCount(then)) => `${was} ${words} · ${change(now, then)}`;
  const time = timeGivenBack(r.done).minutes;
  const timeBefore = timeGivenBack(b.done).minutes;
  const cells: Cell[] = [
    { label: "Leads in", value: formatCount(r.leads.total), context: vs(r.leads.total, b.leads.total), context_text: vs(r.leads.total, b.leads.total), href: links.leads(), action: "Open these contacts" },
  ];
  if (r.funding && b.funding) {
    const f = r.funding;
    cells.push(
      { label: "Applications in", value: formatCount(f.applications), context: `${vs(f.applications, b.funding.applications)}`, context_text: vs(f.applications, b.funding.applications), href: links.funding, action: "Open Funding HQ" },
      { label: "Funded deals", value: formatCount(f.funded), context: `${vs(f.funded, b.funding.funded)} · by funding date`, context_text: `${vs(f.funded, b.funding.funded)} · by funding date`, href: links.funding, action: "Open Funding HQ" },
    );
    if (f.fees_cents !== null && b.funding.fees_cents !== null) {
      const text = `${was} ${formatMoney(b.funding.fees_cents)} · by last payment date`;
      cells.push({ label: "Fees collected", value: formatMoney(f.fees_cents), context: text, context_text: text }); // fees are not a list of their own
    }
  }
  if (r.revenue && b.revenue) {
    const text = `${formatCount(r.revenue.invoices)} invoice${r.revenue.invoices === 1 ? "" : "s"} · ${was} ${formatMoney(b.revenue.cents)}`;
    cells.push({ label: "Revenue from paid invoices", value: formatMoney(r.revenue.cents), context: text, context_text: text, href: links.payments, action: `See ${monthName(month)}'s payments` });
  }
  if (r.recovered && b.recovered) {
    const text = `Paid after a reminder went · ${was} ${formatMoney(b.recovered.cents)}`;
    cells.push({ label: "Money recovered", value: formatMoney(r.recovered.cents), context: text, context_text: text, href: links.payments, action: `See ${monthName(month)}'s payments` });
  }
  const timeText = `${was} ${timeWords(timeBefore)} · how we count is below`;
  cells.push({ label: "Time given back", value: timeWords(time), context: timeText, context_text: `${timeText}. An estimate`, href: "#time-title", action: "See how we count", extra: <Estimate /> });

  // one row from 1280 px whatever the count (2 to 5 cells), so no empty slot shows the hairline colour
  const columns = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 xl:grid-cols-4", 5: "sm:grid-cols-2 xl:grid-cols-5" }[cells.length] ?? "sm:grid-cols-2";
  return (
    <section aria-label="The month in numbers" className="card overflow-hidden">
      <ul className={`grid gap-px bg-border ${columns}`}>
        {cells.map(({ label, value, context, context_text, href, action, extra }) => {
          const body = (
            <>
              <span className="meta flex items-start justify-between gap-2">
                {label}
                {href && <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />}
              </span>
              <span className="mt-1 text-3xl leading-none font-semibold tracking-[-0.02em]">{value}</span>
              <span className="meta mt-1">{context}</span>
              {extra && <span className="mt-1">{extra}</span>}
            </>
          );
          return (
            <li key={label} className="bg-card sm:max-xl:odd:last:col-span-2">
              {href ? (
                <Link href={href} aria-label={`${label} ${value}, ${context_text}. ${action}`} className="flex h-full flex-col gap-1 p-5 hover:bg-accent focus-visible:outline-offset-[-4px]">
                  {body}
                </Link>
              ) : (
                <div className="flex h-full flex-col gap-1 p-5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const Note = ({ children, id }: { children: ReactNode; id?: string }) => (
  <p id={id} className="flex max-w-[72ch] items-start gap-2 text-[0.8125rem] leading-5 text-muted-foreground">
    <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
    <span>{children}</span>
  </p>
);

/** Where the leads came from: each source's leads this month and last, and (money) the revenue its contacts' paid invoices brought. */
export function SourcesPanel({ results: r, before: b, month, links }: { results: MonthResults; before: MonthResults; month: string; links: ResultLinks }) {
  const was = monthName(addMonths(month, -1));
  const revenue = new Map((r.revenue?.sources ?? []).map((s) => [s.source, s.cents]));
  const earlier = new Map(b.leads.sources.map((s) => [s.source, s.leads]));
  const leads = new Map(r.leads.sources.map((s) => [s.source, s.leads]));
  // every source with a lead this month, then any that only earned revenue (an earlier lead paid this month)
  const names = [...bySize(r.leads.sources, (s) => s.leads).map((s) => s.source), ...bySize(r.revenue?.sources ?? [], (s) => s.cents).map((s) => s.source)];
  const rows = [...new Set(names)];
  const most = Math.max(1, ...r.leads.sources.map((s) => s.leads));
  const money = r.revenue !== null;
  return (
    <section aria-labelledby="sources-title" className="card flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="sources-title" className="section-title">Where your leads came from</h2>
        <span className="meta">The source saved on each new contact</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm">No leads came in during {monthName(month)}. A lead is a contact added by hand, by a form or by a lead tool; imports are not counted.</p>
      ) : (
        <div className="-mx-5 overflow-x-auto">
          <table className="data-table [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
            <caption className="sr-only">Leads in {monthName(month)} by source{money ? ", with revenue from paid invoices" : ""}</caption>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col" className="num">Leads</th>
                <th scope="col" className="num max-sm:hidden">{was}</th>
                {money && <th scope="col" className="num">Revenue<span className="max-sm:hidden"> from paid invoices</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((source) => {
                const n = leads.get(source) ?? 0;
                return (
                  <tr key={source ?? ""}>
                    <th scope="row">
                      {n > 0 ? (
                        <AppLink href={links.leads(source)} aria-label={`${sourceLabel(source)}: open the ${formatCount(n)} lead${n === 1 ? "" : "s"}`}>{sourceLabel(source)}</AppLink>
                      ) : (
                        sourceLabel(source)
                      )}
                      <span aria-hidden="true" className="mt-1.5 block h-2 w-full max-w-40 overflow-hidden rounded-full bg-secondary">
                        <span className="block h-full rounded-full bg-chart-2" style={{ width: `${(n / most) * 100}%` }} />
                      </span>
                    </th>
                    <td className="num">{formatCount(n)}</td>
                    <td className="num max-sm:hidden">{formatCount(earlier.get(source) ?? 0)}</td>
                    {money && <td className="num">{formatMoney(revenue.get(source) ?? 0)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {money && (
        <Note>Revenue is the invoices paid in the month, by the source of the deal&apos;s contact. A source can earn revenue in a month it brought no lead.</Note>
      )}
    </section>
  );
}

/** Money recovered (money only): paid after a reminder from the invoice's workflow went (EN227); then deposits and installments collected,
 * a line of its own, never summed into recovered. */
export function RecoveredPanel({ results: r, before: b, month, links }: { results: MonthResults; before: MonthResults; month: string; links: ResultLinks }) {
  if (!r.recovered || !b.recovered || !r.installments || !b.installments) return null;
  const was = monthName(addMonths(month, -1));
  const payments = (n: number) => `${formatCount(n)} payment${n === 1 ? "" : "s"}`;
  return (
    <section aria-labelledby="recovered-title" className="card flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="recovered-title" className="section-title">Money recovered</h2>
        <AppLink href={links.payments} className="text-sm">See {monthName(month)}&apos;s payments</AppLink>
      </div>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-xl font-semibold tabular-nums">{formatMoney(r.recovered.cents)}</span>
        <span className="meta">
          paid after a reminder went · {payments(r.recovered.payments)} · {was} {formatMoney(b.recovered.cents)}
        </span>
      </p>
      <Note>
        A payment counts as recovered when a reminder or follow-up from a workflow on its invoice went before it was paid. A payment made before
        any reminder is not counted.
      </Note>
      <div className="flex flex-col gap-1 border-t pt-3">
        <h3 className="text-sm font-medium">Deposits and installments collected</h3>
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-lg font-semibold tabular-nums">{formatMoney(r.installments.cents)}</span>
          <span className="meta">
            {payments(r.installments.payments)} on split invoices · {was} {formatMoney(b.installments.cents)}
          </span>
        </p>
        <p className="meta">Collected on schedule, so it is not counted as recovered.</p>
      </div>
    </section>
  );
}

const DONE_ICONS: Record<(typeof DONE_LINES)[number]["key"], { icon: LucideIcon; why: string }> = {
  text_back: { icon: PhoneMissed, why: "The missed-call reply went out" },
  review_replies_auto: { icon: MessageCircleReply, why: "Posted on Google by a workflow" },
  approvals: { icon: CircleCheck, why: "A person approved, the workflow sent it" },
  appointments: { icon: CalendarCheck, why: "Booked through Calendly or Cal.com" },
  messages: { icon: Send, why: "To customers; test runs not counted" },
};

/** Done for you: what the CRM did in the month, with last month beside each. */
export function DonePanel({ results: r, before: b, month }: { results: MonthResults; before: MonthResults; month: string }) {
  const was = monthName(addMonths(month, -1));
  return (
    <section aria-labelledby="done-title" className="card flex flex-col gap-1 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="done-title" className="section-title">Done for you</h2>
        <span className="meta">In {monthName(month)}</span>
      </div>
      <ul className="flex flex-col">
        {DONE_LINES.map(({ key, label }) => {
          const { icon: Icon, why } = DONE_ICONS[key];
          return (
            <li key={key} className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-3 border-b py-3 last:border-b-0">
              <span className="flex size-9 items-center justify-center rounded-md bg-secondary">
                <Icon aria-hidden="true" className="size-4" />
              </span>
              <span className="flex flex-col">
                <span className="text-sm font-medium">{label}</span>
                <span className="meta">{why}</span>
              </span>
              <span className="flex flex-col text-right tabular-nums">
                <span className="text-lg leading-6 font-semibold">{formatCount(r.done[key])}</span>
                <span className="meta">
                  {was} {formatCount(b.done[key])}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Time given back, an [A] estimate: each counted action, its minutes each, and how we count. */
export function TimePanel({ results: r, month }: { results: MonthResults; month: string }) {
  const time = timeGivenBack(r.done);
  return (
    <section aria-labelledby="time-title" className="card flex scroll-mt-24 flex-col gap-3 p-5" id="time">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="time-title" className="section-title flex flex-wrap items-center gap-2">
          Time given back <Estimate />
        </h2>
        <span className="meta">
          About {timeWords(time.minutes)} in {monthName(month)}
        </span>
      </div>
      <div className="-mx-5 overflow-x-auto">
        <table className="data-table [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
          <caption className="sr-only">How the time given back is counted</caption>
          <thead>
            <tr>
              <th scope="col">What was done</th>
              <th scope="col" className="num">Count</th>
              <th scope="col" className="num max-sm:hidden">Minutes each</th>
              <th scope="col" className="num">Minutes</th>
            </tr>
          </thead>
          <tbody>
            {time.rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">
                  {row.label}
                  <span className="meta block sm:hidden">{row.minutes} min each</span>
                </th>
                <td className="num">{formatCount(row.count)}</td>
                <td className="num max-sm:hidden">{row.minutes}</td>
                <td className="num">{formatCount(row.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Note id="how-we-count">
        <b className="font-medium text-foreground">How we count.</b> Each action is counted at the minutes shown: our assumption of how long it
        takes a person by hand, not a measurement. Missed-call replies and approved messages are already in the texts and emails. Nothing a
        person did in the app is counted. Only one-to-one sends (replies, reminders, confirmations) are timed: marketing sends such as a
        newsletter are not, because nobody writes those one by one.
      </Note>
    </section>
  );
}

/** The monthly email card (I-4, M-2): when it goes and to whom, this owner's switch and the last email that could not go; or, when it cannot
 * go, what is missing and who can fix it. Agency mail goes out from one client's email (the agency's alert client, Task 21). */
export function EmailCard({ clientId, email, timeZone }: { clientId: number; email: EmailStatus; timeZone: string }) {
  const when = `on the 2nd of each month at 9:00 AM ${cityOf(timeZone)} time`;
  // N-2: only owners read the sending client's name; anyone else reads the account the agency chose
  const account = email.alertClientName ? `${email.alertClientName}'s email account` : "the email account the agency chose";
  const from = email.alertClientName;
  const connections = (id: number) => `/clients/${id}/settings/connections`;
  const open = (href: string, words: string) => (
    // a long client name wraps instead of widening a phone screen
    <Link href={href} className={cn(buttonVariants({ variant: "outline" }), "h-auto min-h-9 max-w-full shrink py-1.5 text-left whitespace-normal")}>
      {words}
    </Link>
  );
  let body: ReactNode;
  if (email.demo) body = <p className="text-sm">This is a demo agency: no email is sent. Owners of a real agency get these numbers by email {when}.</p>;
  else if (email.alertClientId === null)
    body = email.owner ? (
      <Row>
        <p className="text-sm">
          Agency mail, these monthly results among it, goes out from one client&apos;s email account, and none is chosen yet. In that client&apos;s
          Connections, connect its email, then choose &ldquo;Use this client&apos;s email for agency alerts and the monthly results&rdquo;.
        </p>
        {open(connections(clientId), "Open Connections")}
      </Row>
    ) : (
      <p className="text-sm">Agency mail goes out from one client&apos;s email account, and none is chosen yet. Ask an owner to choose one.</p>
    );
  else if (!email.sender)
    body = email.owner ? (
      <Row>
        <p className="text-sm">Agency mail goes out from {account}, which is not connected. Connect it to get this by email.</p>
        {open(connections(email.alertClientId), `Open ${from}'s Connections`)}
      </Row>
    ) : (
      <p className="text-sm">Agency mail goes out from {account}, which is not connected. Ask an owner to connect it.</p>
    );
  else if (!email.owner) body = <p className="text-sm">The agency&apos;s owners get these numbers by email {when}, from {account}.</p>;
  else {
    const failed = email.last && email.last.status !== "sent" && email.last.status !== "queued" && email.last.code !== "UNSUBSCRIBED" ? email.last : null;
    body = (
      <>
        {failed && (
          <p className="flex items-start gap-2 text-sm text-destructive">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            Your {monthWords(failed.month.slice(0, 7))} results email could not be sent: {reasonText(failed.code)}.
          </p>
        )}
        <ResultsEmailToggle clientId={clientId} on={email.emailed} when={`${when}, from ${account}`} lastSent={email.lastSentAt ? formatDateTime(email.lastSentAt, timeZone) : null} />
      </>
    );
  }
  return (
    <section aria-labelledby="email-title" className="card flex flex-col gap-3 p-5">
      <h2 id="email-title" className="section-title flex items-center gap-2">
        <Mail aria-hidden="true" className="size-4" />
        Monthly email
      </h2>
      {body}
    </section>
  );
}

const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">{children}</div>;
