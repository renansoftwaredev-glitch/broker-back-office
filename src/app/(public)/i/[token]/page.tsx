import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { InvoicePageActions } from "@/components/invoice-page-actions";
import { formatPhone } from "@/lib/contacts/phone";
import { dayWords } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { lateFeeWords, percentWords, rateWords } from "@/lib/payments/invoice-math";
import { INVOICE_PAGE_STATUS, readInvoiceView, readVoidedView } from "@/lib/payments/invoice-view";
import { isLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: { absolute: "Invoice" }, robots: { index: false, follow: false }, referrer: "no-referrer" };

// The paper: no page margin, so a browser never prints its own header or footer (they would show the address, and so the token); the
// page pads itself, and the buttons are not printed.
const INVOICE_PRINT_CSS = ["@page { size: letter; margin: 0 }", "@media print { html { font-size: 12px; } body, [data-proposal] { background: #fff; } [data-invoice] { padding: 0.6in; } }"].join("\n");

// The customer's invoice (engine Task 34a, ghl-gaps #3): /i/<token>, the token its only check, no-store and never indexed (next.config.ts).
// invoice_view runs with the service role, as the signer link's page does (the page has no user; ruling 52's anon list is unchanged), and
// rendering writes nothing: the open is recorded by InvoicePageActions once the page has loaded. Its business details, the customer, the
// line, the totals, the due date, the status, the pay button when the provider made a page (it opens the provider's own page; card
// numbers never touch Trifecta), the terms, and Print or save as PDF. No amount is ever in an address. Errors log their code only.
// Task 35: an invoice paid in parts lists its payments, each with its own Pay button; one payment says which it is; the late fee the
// business charges, when it applies to this invoice, is said before it is due (the 34b carry).
export default async function InvoicePage({ params }: PageProps<"/i/[token]">) {
  const { token } = await params;
  if (!isLinkToken(token)) notFound();
  const { data, error } = await createAdminSupabase().rpc("invoice_view", { p_token: token, p_record: false });
  if (error) {
    console.error("could not load an invoice", { code: error.code });
    throw new Error("Could not load the invoice.");
  }
  // EN191 (review M7): a voided invoice says so with the business name, and nothing of the customer, the line or the amounts
  const voided = readVoidedView(data);
  if (voided)
    return (
      <main className="mx-auto flex w-full max-w-[72ch] flex-col gap-3 px-4 py-16 sm:px-6">
        <h1 className="page-title break-words">{voided.business}</h1>
        <p>This invoice was voided.</p>
      </main>
    );
  const v = readInvoiceView(data) ?? notFound();
  const status = INVOICE_PAGE_STATUS[v.status] ?? "Open";
  const payable = v.status === "open" || v.status === "partially_paid";
  const phone = v.business.phone ? (/^\+[1-9]\d{1,14}$/.test(v.business.phone) ? formatPhone(v.business.phone) : v.business.phone) : null;
  const parts = v.installments;
  const partPayable = parts.some((part) => part.pay_url && (part.status === "open" || part.status === "partially_paid"));

  return (
    <main data-invoice className="mx-auto flex w-full max-w-[52rem] flex-col gap-8 px-4 py-10 sm:px-8">
      <style href="invoice-paper" precedence="default">
        {INVOICE_PRINT_CSS}
      </style>
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          {v.business.logo_url && (
            // an outside image the business chose; no referrer goes with it (the page's own address holds the token)
            // eslint-disable-next-line @next/next/no-img-element
            <img src={v.business.logo_url} alt={`${v.business.name} logo`} referrerPolicy="no-referrer" className="mb-2 max-h-16 max-w-48 object-contain" />
          )}
          <p className="text-lg font-semibold break-words">{v.business.name}</p>
          {v.business.address && <p className="text-sm break-words whitespace-pre-line">{v.business.address}</p>}
          {phone && <p className="text-sm">{phone}</p>}
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <h1 className="page-title break-words">
            {v.title} {v.number}
          </h1>
          {v.installment && (
            <p className="text-sm">
              Payment {v.installment.seq} of {v.installment.count} of invoice {v.installment.parent_number}
            </p>
          )}
          <p className="text-sm">
            Status: <strong>{status}</strong>
          </p>
        </div>
      </header>

      <div className="grid gap-6 sm:grid-cols-2">
        <section aria-labelledby="bill-to" className="flex min-w-0 flex-col gap-1">
          <h2 id="bill-to" className="text-sm font-medium text-muted-foreground">
            Bill to
          </h2>
          {v.customer ? (
            <>
              {v.customer.name && <p className="break-words">{v.customer.name}</p>}
              {v.customer.company && <p className="break-words">{v.customer.company}</p>}
              {v.customer.address.map((line) => (
                <p key={line} className="break-words">
                  {line}
                </p>
              ))}
              {v.customer.email && <p className="break-words">{v.customer.email}</p>}
            </>
          ) : (
            <p>Not stated</p>
          )}
        </section>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm sm:justify-self-end">
          <dt className="text-muted-foreground">Issued</dt>
          <dd>{dayWords(v.issued_on)}</dd>
          <dt className="text-muted-foreground">Due</dt>
          <dd>{v.due_on ? dayWords(v.due_on) : parts.length ? `In ${parts.length} payments` : "Not stated"}</dd>
        </dl>
      </div>

      <div className="overflow-x-auto">
        <table className="data-table w-full">
          <caption className="sr-only">What this invoice is for</caption>
          <thead>
            <tr>
              <th scope="col">Description</th>
              <th scope="col" className="num">
                Quantity
              </th>
              <th scope="col" className="num">
                Price
              </th>
              <th scope="col" className="num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {v.lines.map((line, i) => (
              <tr key={i}>
                <td className="break-words">{line.description}</td>
                <td className="num">{line.quantity}</td>
                <td className="num">{formatMoney(line.unit_cents)}</td>
                <td className="num">{formatMoney(line.amount_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl aria-label="Totals" className="grid grid-cols-[auto_auto] justify-end gap-x-6 gap-y-1 text-sm">
        {v.money && (
          <>
            <dt>Subtotal</dt>
            <dd className="num">{formatMoney(v.money.subtotal_cents)}</dd>
            {v.money.discount_cents > 0 && (
              <>
                <dt>Discount{v.money.discount_bp !== null ? ` ${percentWords(v.money.discount_bp)}` : ""}</dt>
                <dd className="num">−{formatMoney(v.money.discount_cents)}</dd>
              </>
            )}
            {v.money.coupon_cents > 0 && (
              <>
                <dt>Coupon {v.money.coupon_code}</dt>
                <dd className="num">−{formatMoney(v.money.coupon_cents)}</dd>
              </>
            )}
            {v.money.taxes.map((tax) => (
              <Fragment key={tax.label}>
                <dt>
                  {tax.label} {rateWords(tax.rate_ppm)}
                  {v.money!.tax_inclusive ? " (included)" : ""}
                </dt>
                <dd className="num">{formatMoney(tax.cents)}</dd>
              </Fragment>
            ))}
          </>
        )}
        <dt>Total</dt>
        <dd className="num">{formatMoney(v.total_cents)}</dd>
        <dt>Paid</dt>
        <dd className="num">{formatMoney(v.paid_cents)}</dd>
        {v.waived_cents ? (
          <>
            <dt>Waived</dt>
            <dd className="num">{formatMoney(v.waived_cents)}</dd>
          </>
        ) : null}
        <dt className="font-semibold">Amount due</dt>
        <dd className="num font-semibold">{formatMoney(v.due_cents)}</dd>
      </dl>

      {parts.length > 0 && (
        <section aria-labelledby="payments" className="flex flex-col gap-2">
          <h2 id="payments" className="text-sm font-medium text-muted-foreground">
            Payments
          </h2>
          <div className="overflow-x-auto">
            <table className="data-table w-full">
              <caption className="sr-only">The payments of this invoice</caption>
              <thead>
                <tr>
                  <th scope="col">Payment</th>
                  <th scope="col">Due</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col" className="print:hidden">
                    <span className="sr-only">Pay</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {parts.map((part) => {
                  const open = part.status === "open" || part.status === "partially_paid";
                  return (
                    <tr key={part.number}>
                      <td className="break-words">{part.label.replace(/ on \S+$/, "")}</td>
                      <td className="whitespace-nowrap">{part.due_on ? dayWords(part.due_on) : "Not stated"}</td>
                      <td className="num whitespace-nowrap">{formatMoney(part.amount_cents)}</td>
                      <td>{INVOICE_PAGE_STATUS[part.status] ?? "Open"}</td>
                      <td className="print:hidden">
                        {open && part.pay_url && (
                          <a href={part.pay_url} rel="noopener noreferrer" className="inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                            Pay {formatMoney(Math.max(part.amount_cents - part.paid_cents, 0))}
                            <span className="sr-only"> for {part.label.replace(/ on \S+$/, "").toLowerCase()}</span>
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {payable && v.late_fee && (
        <p className="text-sm">
          <span className="font-medium">If it is paid late, a late fee is charged:</span> {lateFeeWords(v.late_fee)}.
        </p>
      )}

      {v.terms && (
        <section aria-labelledby="terms" className="flex flex-col gap-1">
          <h2 id="terms" className="text-sm font-medium text-muted-foreground">
            Terms and notes
          </h2>
          <p className="text-sm break-words whitespace-pre-line">{v.terms}</p>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3 print:hidden">
        {payable && v.pay_url && (
          <a href={v.pay_url} rel="noopener noreferrer" className="inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Pay {formatMoney(v.due_cents)}
          </a>
        )}
        <InvoicePageActions />
      </div>
      {payable && !v.pay_url && !partPayable && (
        <p className="text-sm">
          To pay, contact {v.business.name}
          {phone ? ` at ${phone}` : ""}.
        </p>
      )}
    </main>
  );
}
