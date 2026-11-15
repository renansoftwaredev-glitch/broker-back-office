import { Banknote, Receipt } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { FilterForm } from "@/components/filter-form";
import { NewInvoiceButton } from "@/components/new-invoice-button";
import { SelectField, TextField } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { isStatusOnly } from "@/lib/automation/content";
import { contactName } from "@/lib/contacts/phone";
import { getClient, getClientPowers, getDemoClient, param, parseId } from "@/lib/data/load";
import { DEMO_WORDS } from "@/lib/demo/words";
import { loadInvoices, loadInvoiceTotals, loadTransactions } from "@/lib/data/invoices";
import { dayWords, formatDateTime } from "@/lib/format";
import { positiveInt } from "@/lib/ids";
import { formatMoney } from "@/lib/money";
import { PROVIDER_NAMES, isPaymentProvider } from "@/lib/payments/capabilities";
import { FILTER_WORDS, filterQuery, INVOICE_FILTERS, invoiceStateWords, paymentStateWords, readInvoiceFilters, stateTone } from "@/lib/payments/invoice-list";
import { Chip } from "@/components/ui/chip";
import { nextChargeCell, planName, priceWords, providerName, SUBSCRIPTION_VIEW_COLUMNS, type SubscriptionView, subscriptionState } from "@/lib/payments/subscription-view";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "Payments" };

// what is still owed on an invoice (nothing on a void or closed one)
const dueCents = (i: { status: string; total_cents: number; amount_paid_cents: number }) =>
  ["void", "uncollectible"].includes(i.status) ? 0 : Math.max(i.total_cents - i.amount_paid_cents, 0);

const INTRO = INTROS.payments;

const PAGE_SIZE = 100;
const SUBSCRIPTIONS_SHOWN = 100; // [A]
const TOTAL_WORDS = { draft: "Draft", due: "Due", overdue: "Overdue", received: "Received" } as const;
const NONE_WORDS = { draft: "No drafts", due: "Nothing due", overdue: "Nothing overdue", received: "Nothing received yet" } as const;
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
  const [client, powers, demo] = await Promise.all([getClient(clientId), getClientPowers(clientId), getDemoClient(clientId)]);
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
            {/* Task 98-2e: an invoice starts here too (pick the customer first); none for credit repair while it is on hold (EN7); DS-10 (C551):
                none on a typed demo client, which sends nothing, and the reason in its place */}
            {client.pack_key !== "credit-repair" && (demo ? <span className="meta">{DEMO_WORDS.noLive}</span> : <NewInvoiceButton clientId={clientId} statusOnly={isStatusOnly(client.pack_key)} />)}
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
              {/* audit S8: nothing to count reads as words at body size, not a big $0.00 */}
              {t.count === 0 && t.cents === 0 ? (
                <span className="py-1 text-sm">{NONE_WORDS[t.key]}</span>
              ) : (
                <span className="text-xl font-semibold tabular-nums">{formatMoney(t.cents)}</span>
              )}
              <span className="meta">
                {t.count} {t.count === 1 ? (t.key === "received" ? "invoice paid" : "invoice") : t.key === "received" ? "invoices paid" : "invoices"}
              </span>
            </li>
          ))}
        </ul>
        <p className="meta">Due and Overdue count what is still owed; Received counts what was paid. Overdue is past its due date today, {dayWords(today)}.</p>
      </section>

      {/* Task 98-2e (S6): the filters apply as they are chosen; the dates, status and number are not personal data, so they stay in the address */}
      <FilterForm
        label="Filter invoices"
        action={base}
        filtered={filtered}
        quiet={list.rows.length === 0}
        // 98-2 review I-2: the result in words, for a screen reader (the list itself changes without a page load)
        result={
          !filtered
            ? ""
            : list.rows.length === 0
              ? "No invoices match these filters."
              : `${list.more ? "More than " : ""}${page * PAGE_SIZE + list.rows.length} ${list.rows.length === 1 && !list.more && page === 0 ? "invoice matches" : "invoices match"} these filters.`
        }
      >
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
      </FilterForm>

      {list.rows.length === 0 ? (
        <EmptyState icon={Receipt} title={filtered ? "No invoices match these filters" : "No invoices yet"}>
          {filtered ? "Change the dates, the status or the search, or clear the filters." : "Make one from a contact's or a deal's page."}
        </EmptyState>
      ) : (
        <div className="flex flex-col">
          {/* Task 98-2e: a table on a wide screen, one stacked row per invoice under 768 px (number and state, then customer and amount due) */}
          <DataList
            caption="Invoices, newest first"
            rows={list.rows}
            rowKey={(i) => i.id}
            className={page > 0 || list.more ? "rounded-b-none" : undefined}
            columns={[
              {
                header: "Number",
                phone: "title",
                className: "whitespace-nowrap",
                cell: (i) => (
                  <>
                    {/* the number opens the invoice where its actions are: its contact's Invoices */}
                    {i.contact_id ? (
                      <AppLink href={`/clients/${clientId}/contacts/${i.contact_id}#invoices`} className="font-semibold no-underline hover:underline">
                        {i.number}
                      </AppLink>
                    ) : (
                      <span className="font-semibold">{i.number}</span>
                    )}
                    {i.kind === "payment_link" && <span className="meta block font-normal">Payment link</span>}
                  </>
                ),
              },
              { header: "Customer", phone: "meta", className: "max-md:!font-normal", cell: (i) => who(i.contacts, i.contact_id) },
              { header: "What it is for", phone: "below", className: "[overflow-wrap:anywhere] max-md:text-sm max-md:text-muted-foreground", cell: (i) => i.description ?? "" },
              { header: "Issued", phone: "hide", className: "whitespace-nowrap", cell: (i) => (i.status === "draft" ? "Not sent" : formatDateTime(i.sent_at ?? i.created_at, client.timezone)) },
              { header: "Due", phone: "hide", className: "whitespace-nowrap", cell: (i) => (i.due_on ? dayWords(i.due_on) : "None") },
              { header: "Total", phone: "hide", num: true, cell: (i) => formatMoney(i.total_cents) },
              {
                header: "Amount due",
                phone: "meta",
                num: true,
                // on a phone the amount due shows only when something is due (no "$0.00 due" on a paid row: 98-2 review M-8)
                unit: (i) => (dueCents(i) > 0 ? "due" : ""),
                cell: (i) => (dueCents(i) > 0 ? formatMoney(dueCents(i)) : <span className="max-md:hidden">{formatMoney(0)}</span>),
              },
              {
                header: "Status",
                phone: "aside",
                cell: (i) => {
                  const words = invoiceStateWords(i, today);
                  return (
                    <Chip dot tone={stateTone(words)}>
                      {words}
                    </Chip>
                  );
                },
              },
            ]}
          />
          {(page > 0 || list.more) && (
            <nav aria-label="Pages" className="card flex items-center gap-4 rounded-t-none border-t-0 px-4 py-3 text-sm">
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
          <EmptyState icon={Banknote} title={filters.from || filters.to ? "No payments in these dates" : "No payments yet"}>
            Card payments, pay links paid and payments you record show here, with any refunds.
          </EmptyState>
        ) : (
          // a table on a wide screen, one stacked row per payment on a phone (date and state; customer, amount and how it was paid)
          <DataList
            caption="Payments, newest first, with refunds"
            rows={payments}
            rowKey={(p) => p.id}
            columns={[
              { header: "Date", phone: "title", className: "whitespace-nowrap max-md:font-semibold", cell: (p) => formatDateTime(p.paid_at ?? p.created_at, client.timezone) },
              { header: "Customer", phone: "meta", className: "max-md:!font-normal", cell: (p) => who(p.contacts, p.contact_id) },
              { header: "Invoice", phone: "hide", className: "whitespace-nowrap", cell: (p) => p.invoices?.number ?? "None" },
              {
                header: "Paid with",
                phone: "meta",
                className: "max-md:!font-normal",
                cell: (p) => `${p.provider === "manual" ? "Manual" : isPaymentProvider(p.provider) ? PROVIDER_NAMES[p.provider] : p.provider}${p.method ? `, ${METHOD_WORDS[p.method] ?? p.method}` : ""}`,
              },
              { header: "Amount", phone: "meta", num: true, cell: (p) => formatMoney(p.amount_cents) },
              { header: "Refunded", phone: "hide", num: true, cell: (p) => formatMoney(p.refunded_cents) },
              { header: "Status", phone: "aside", cell: (p) => paymentStateWords(p) },
            ]}
          />
        )}
        {payments.length === 50 && <p className="meta">Showing the newest 50. Choose dates to see others.</p>}
      </section>
    </div>
  );
}
