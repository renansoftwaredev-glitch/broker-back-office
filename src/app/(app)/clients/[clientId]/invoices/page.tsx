import { Receipt } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SelectField, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { isStatusOnly } from "@/lib/automation/content";
import { contactName } from "@/lib/contacts/phone";
import { getClient, getClientPowers, param, parseId } from "@/lib/data/load";
import { loadInvoices, loadInvoiceTotals, loadTransactions } from "@/lib/data/invoices";
import { dayWords, formatDateTime } from "@/lib/format";
import { positiveInt } from "@/lib/ids";
import { formatMoney } from "@/lib/money";
import { PROVIDER_NAMES, isPaymentProvider } from "@/lib/payments/capabilities";
import { FILTER_WORDS, filterQuery, INVOICE_FILTERS, invoiceStateWords, paymentStateWords, readInvoiceFilters } from "@/lib/payments/invoice-list";
import { Chip } from "@/components/ui/chip";
import { nextChargeCell, planName, priceWords, providerName, SUBSCRIPTION_VIEW_COLUMNS, type SubscriptionView, subscriptionState } from "@/lib/payments/subscription-view";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Payments" };

const INTRO = "Invoices you sent, what is owed and what came in.";

const PAGE_SIZE = 100;
const SUBSCRIPTIONS_SHOWN = 100; // [A]
const TOTAL_WORDS = { draft: "Draft", due: "Due", overdue: "Overdue", received: "Received" } as const;
const METHOD_WORDS: Record<string, string> = { cash: "Cash", check: "Check", other: "Other", card: "Card", ach: "Bank transfer", wallet: "Wallet", financing: "Financing" };

// The client's invoices (engine Task 34a, ghl-gaps #4): four totals (Draft, Due, Overdue, Received: a count and an amount each), a date
// range, a status filter and a search on the number or what it is for (the filters are in the address; no customer data is), the
// invoices and payment links newest first, an export of the same list as CSV, and the payments in the range with their refunds. A
// funding or credit-repair client's money is for owners, admins and staff with the money permission only (EN10): anyone else reads a
// sentence. Each invoice's actions are on its contact's page. Task 37: the subscriptions at the payment provider (not repeating invoices),
// running ones first; each is cancelled on its customer's page.
export default async function InvoicesPage({ params, searchParams }: PageProps<"/clients/[clientId]/invoices">) {
  const clientId = parseId((await params).clientId);
  const query = await searchParams;
  const filters = readInvoiceFilters(query);
  const page = (positiveInt(param(query.page)) ?? 1) - 1;
  const [client, powers] = await Promise.all([getClient(clientId), getClientPowers(clientId)]);
  const base = `/clients/${clientId}/invoices`;
  const heading = <PageHeader title="Payments" intro={INTRO} />;
  if (isStatusOnly(client.pack_key) && !powers.money)
    return (
      <div className="flex flex-col gap-6">
        {heading}
        <p>Only owners, admins and staff with the money permission see this client&apos;s invoices.</p>
      </div>
    );

  const supabase = await createServerSupabase();
  const today = localDate(new Date(), client.timezone);
  const [totals, list, payments, subscriptionsRead] = await Promise.all([
    loadInvoiceTotals(supabase, clientId, filters),
    loadInvoices(supabase, clientId, client.timezone, today, filters, { offset: page * PAGE_SIZE, limit: PAGE_SIZE }),
    loadTransactions(supabase, clientId, client.timezone, filters),
    // Task 37: subscriptions at the payment provider, running ones first (row-level security applies the money rule, EN10)
    supabase
      .from("subscriptions")
      .select(`${SUBSCRIPTION_VIEW_COLUMNS}, contacts(first_name, last_name, email, phone)`)
      .eq("client_id", clientId)
      .order("canceled_at", { ascending: false, nullsFirst: true }) // the ones never cancelled first, so the cap keeps them
      .order("id", { ascending: false })
      .limit(SUBSCRIPTIONS_SHOWN),
  ]);
  if (subscriptionsRead.error) throw new Error(`could not load the subscriptions: ${subscriptionsRead.error.code}`);
  // running, then ending at the period's end, then cancelled; by the next charge inside each
  const rank = (sub: SubscriptionView) => (sub.status === "canceled" ? 2 : sub.cancel_at_period_end ? 1 : 0);
  const subscriptions = ((subscriptionsRead.data ?? []) as (SubscriptionView & { contacts: Parameters<typeof contactName>[0] | null })[]).sort(
    (a, b) => rank(a) - rank(b) || (a.next_charge_on ?? "9999").localeCompare(b.next_charge_on ?? "9999") || b.id - a.id,
  );
  const filtered = Boolean(filters.from || filters.to || filters.status || filters.q);
  const who = (person: Parameters<typeof contactName>[0] | null, contactId: number | null) =>
    person && contactId ? <AppLink href={`/clients/${clientId}/contacts/${contactId}#invoices`}>{contactName(person)}</AppLink> : "No contact";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Payments"
        intro={INTRO}
        actions={
          <>
            {/* the payment provider and invoice defaults live in Settings, for owners and admins (direction §3.5) */}
            {powers.admin && (
              <AppLink href={`/clients/${clientId}/settings/payments`} className="text-sm">
                Payment settings
              </AppLink>
            )}
            <a href={`${base}/export${filterQuery(filters)}`} className={buttonVariants({ variant: "outline" })} download>
              Export CSV
            </a>
          </>
        }
      />

      <section aria-labelledby="totals-title" className="flex flex-col gap-2">
        <h2 id="totals-title" className="section-title">
          Totals{filters.from || filters.to ? " for the dates chosen" : ""}
        </h2>
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {totals.map((t) => (
            <li key={t.key} className="card flex flex-col gap-1 p-4">
              <span className="text-sm text-muted-foreground">{TOTAL_WORDS[t.key]}</span>
              <span className="text-xl font-semibold tabular-nums">{formatMoney(t.cents)}</span>
              <span className="meta">
                {t.count} {t.count === 1 ? (t.key === "received" ? "invoice paid" : "invoice") : t.key === "received" ? "invoices paid" : "invoices"}
              </span>
            </li>
          ))}
        </ul>
        <p className="meta">Due and Overdue count what is still owed; Received counts what was paid. Overdue is past its due date today, {dayWords(today)}.</p>
      </section>

      {/* keyed by the filters, so after "Clear filters" (a client-side navigation) the fields show what applies, not what was typed */}
      <form key={filterQuery(filters)} aria-label="Filter invoices" action={base} method="get" className="flex flex-wrap items-end gap-3">
        <TextField label="Made from" id="from" type="date" defaultValue={filters.from ?? ""} />
        <TextField label="Made to" id="to" type="date" defaultValue={filters.to ?? ""} />
        <SelectField label="Status" id="status" defaultValue={filters.status ?? ""}>
          <option value="">Any status</option>
          {INVOICE_FILTERS.map((key) => (
            <option key={key} value={key}>
              {FILTER_WORDS[key]}
            </option>
          ))}
        </SelectField>
        <TextField label="Number or what it is for" id="q" maxLength={40} autoComplete="off" defaultValue={filters.q} />
        <Button type="submit" variant="secondary">
          Apply
        </Button>
        {filtered && (
          <AppLink href={base} className="self-center text-sm">
            Clear filters
          </AppLink>
        )}
      </form>

      {list.rows.length === 0 ? (
        <EmptyState icon={Receipt} title={filtered ? "No invoices match these filters" : "No invoices yet"}>
          {filtered ? "Change the dates, the status or the search, or clear the filters." : "Make one from a contact's or a deal's page."}
        </EmptyState>
      ) : (
        <div className="card relative overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Invoices, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Number</th>
                <th scope="col">Customer</th>
                <th scope="col">What it is for</th>
                <th scope="col">Issued</th>
                <th scope="col">Due</th>
                <th scope="col" className="num">Total</th>
                <th scope="col" className="num">Amount due</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((i) => (
                <tr key={i.id}>
                  <th scope="row" className="whitespace-nowrap">
                    {i.number}
                    {i.kind === "payment_link" && <span className="meta block font-normal">Payment link</span>}
                  </th>
                  <td>{who(i.contacts, i.contact_id)}</td>
                  <td className="[overflow-wrap:anywhere]">{i.description ?? ""}</td>
                  <td className="whitespace-nowrap">{i.status === "draft" ? "Not sent" : formatDateTime(i.sent_at ?? i.created_at, client.timezone)}</td>
                  <td className="whitespace-nowrap">{i.due_on ? dayWords(i.due_on) : "None"}</td>
                  <td className="num">{formatMoney(i.total_cents)}</td>
                  <td className="num">{formatMoney(["void", "uncollectible"].includes(i.status) ? 0 : Math.max(i.total_cents - i.amount_paid_cents, 0))}</td>
                  <td>{invoiceStateWords(i, today)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(page > 0 || list.more) && (
            <nav aria-label="Pages" className="flex items-center gap-4 border-t px-4 py-3 text-sm">
              {page > 0 && <AppLink href={`${base}${filterQuery(filters, { page: String(page) })}`} rel="prev">Previous page</AppLink>}
              <span>Page {page + 1}</span>
              {list.more && <AppLink href={`${base}${filterQuery(filters, { page: String(page + 2) })}`} rel="next">Next page</AppLink>}
            </nav>
          )}
        </div>
      )}

      {subscriptions.length > 0 && (
        <section aria-labelledby="subscriptions-title" className="flex flex-col gap-2">
          <h2 id="subscriptions-title" className="section-title">Subscriptions</h2>
          <p className="meta">Plans at your payment provider, which charges the saved card. Cancel one on its customer&apos;s page. Repeating invoices are different: this app sends them, and they are under Invoices.</p>
          <div className="card relative overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">Subscriptions, running first</caption>
              <thead>
                <tr>
                  <th scope="col">Customer</th>
                  <th scope="col">Plan</th>
                  <th scope="col" className="num">Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col">Next charge</th>
                  <th scope="col">Provider</th>
                </tr>
              </thead>
              <tbody>
                {subscriptions.map((sub) => {
                  const state = subscriptionState(sub);
                  return (
                    <tr key={sub.id}>
                      <th scope="row" className="font-normal">
                        {sub.contacts && sub.contact_id ? <AppLink href={`/clients/${clientId}/contacts/${sub.contact_id}#subscriptions`}>{contactName(sub.contacts)}</AppLink> : "No contact"}
                      </th>
                      <td className="min-w-36 break-words">{planName(sub)}</td>
                      <td className="num min-w-24">{priceWords(sub)}</td>
                      <td>
                        <Chip tone={state.tone} dot>
                          {state.words}
                        </Chip>
                      </td>
                      <td className="whitespace-nowrap">{nextChargeCell(sub)}</td>
                      <td>{providerName(sub.provider)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {subscriptions.length === SUBSCRIPTIONS_SHOWN && <p className="meta">Showing {SUBSCRIPTIONS_SHOWN}. Each customer&apos;s page lists all of theirs.</p>}
        </section>
      )}

      <section aria-labelledby="transactions-title" className="flex flex-col gap-2">
        <h2 id="transactions-title" className="section-title">Transactions</h2>
        {payments.length === 0 ? (
          <p className="meta">No payments{filters.from || filters.to ? " in these dates" : " yet"}.</p>
        ) : (
          <div className="card relative overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">Payments, newest first, with refunds</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Invoice</th>
                  <th scope="col">Paid with</th>
                  <th scope="col" className="num">Amount</th>
                  <th scope="col" className="num">Refunded</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap">{formatDateTime(p.paid_at ?? p.created_at, client.timezone)}</td>
                    <td>{who(p.contacts, p.contact_id)}</td>
                    <td className="whitespace-nowrap">{p.invoices?.number ?? "None"}</td>
                    <td>
                      {p.provider === "manual" ? "Manual" : isPaymentProvider(p.provider) ? PROVIDER_NAMES[p.provider] : p.provider}
                      {p.method ? `, ${METHOD_WORDS[p.method] ?? p.method}` : ""}
                    </td>
                    <td className="num">{formatMoney(p.amount_cents)}</td>
                    <td className="num">{formatMoney(p.refunded_cents)}</td>
                    <td>{paymentStateWords(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {payments.length === 50 && <p className="meta">Showing the newest 50. Choose dates to see others.</p>}
      </section>
    </div>
  );
}
