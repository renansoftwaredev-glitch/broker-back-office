import { CircleCheck, CircleX, Clock } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { EstimateViewBeacon } from "@/components/estimate-view-beacon";
import { formatPhone } from "@/lib/contacts/phone";
import { dayWords } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { percentWords, rateWords } from "@/lib/payments/invoice-math";
import { linkKey } from "@/lib/link-key";
import { invoiceToken } from "@/lib/payments/invoice-link";
import { splitInstallments } from "@/lib/payments/schedule";
import { isLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

export const metadata: Metadata = { title: { absolute: "Estimate" }, robots: { index: false, follow: false }, referrer: "no-referrer" };

type Money = { subtotal_cents: number; discount_cents: number; discount_bp: number | null; coupon_code: string | null; coupon_cents: number; taxes: { label: string; rate_ppm: number; cents: number }[]; tax_inclusive: boolean };
type View = {
  client_id: number;
  number: string;
  title: string;
  status: "open" | "accepted" | "declined" | "expired";
  issued_on: string;
  expires_on: string | null;
  decided_on: string | null;
  total_cents: number;
  lines: { description: string; quantity: number; unit_cents: number; amount_cents: number }[];
  money: Money;
  split_plan: { deposit_bp?: number; count: number; every_days: number } | null;
  terms: string | null;
  invoice: { id: number; number: string; open: boolean } | null;
  business: { name: string; address: string | null; phone: string | null; logo_url: string | null };
  customer: { name: string | null; company: string | null; email: string | null; address: string[] } | null;
};

const LINK = "underline underline-offset-3 hover:text-foreground/80";

// The customer's estimate (engine Task 36): /e/<token>, the token its only check, no-store and never indexed (next.config.ts), 375 px
// first. estimate_view runs with the service role (the page has no user) and writes nothing: only the Accept or Decline POST (its answer
// route) decides, so a link scanner that opens the page changes nothing. Task 101: the first open in a browser is recorded by the page's
// script (EstimateViewBeacon, a POST), never by the render. The business, the lines and totals, what the customer pays if
// they accept (the deposit and payments it names), the terms, then Accept (one button) or Decline with an optional reason. Accepted, it
// links the invoice's own page; declined or expired, it says so in plain words. Errors log their code only.
export default async function EstimatePage({ params }: PageProps<"/e/[token]">) {
  const { token } = await params;
  if (!isLinkToken(token)) notFound();
  const { data, error } = await createAdminSupabase().rpc("estimate_view", { p_token: token });
  if (error) {
    console.error("could not load an estimate", { code: error.code });
    throw new Error("Could not load the estimate.");
  }
  if (!data) notFound();
  const raw = data as { status?: string; business?: { name?: string } };
  if (raw.status === "void")
    return (
      <main className="mx-auto flex w-full max-w-[72ch] flex-col gap-3 px-4 py-16 sm:px-6">
        <h1 className="page-title break-words">{raw.business?.name}</h1>
        <p>This estimate was withdrawn.</p>
      </main>
    );
  const v = data as View;
  const phone = v.business.phone ? (/^\+[1-9]\d{1,14}$/.test(v.business.phone) ? formatPhone(v.business.phone) : v.business.phone) : null;
  const call = phone ? ` Call ${phone}.` : "";
  const plan = v.split_plan ? splitInstallments(v.total_cents, { ...(v.split_plan.deposit_bp && { deposit: { percent_bp: v.split_plan.deposit_bp } }), count: v.split_plan.count, firstDue: "2000-01-01", everyDays: v.split_plan.every_days }) : [];
  // SEC-1: the invoice's own link (its key, made when the invoice was opened; at most the key is made here, never the link's hash)
  const invoiceLink = v.invoice?.open ? `/i/${invoiceToken(v.client_id, v.invoice.id, await linkKey(scopedDb(createAdminSupabase(), v.client_id), "invoice", v.invoice.id))}` : null;
  const m = v.money;

  const outcome =
    v.status === "accepted" ? (
      <div role="status" className="flex items-start gap-3 rounded-lg bg-success-soft p-4">
        <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
        <div className="flex flex-col gap-1">
          <p className="font-semibold">You accepted this estimate{v.decided_on ? ` on ${dayWords(v.decided_on)}` : ""}.</p>
          {invoiceLink ? (
            <p>
              Your invoice {v.invoice!.number} is ready.{" "}
              <a href={invoiceLink} className={`font-medium ${LINK}`}>
                View and pay invoice {v.invoice!.number}
              </a>
            </p>
          ) : (
            <p>{v.business.name} will send your invoice.</p>
          )}
        </div>
      </div>
    ) : v.status === "declined" ? (
      <div role="status" className="flex items-start gap-3 rounded-lg bg-secondary p-4">
        <CircleX aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
        <div className="flex flex-col gap-1">
          <p className="font-semibold">You declined this estimate{v.decided_on ? ` on ${dayWords(v.decided_on)}` : ""}.</p>
          <p>
            {v.business.name} has been told. To talk it over, contact them.{call}
          </p>
        </div>
      </div>
    ) : v.status === "expired" ? (
      <div role="status" className="flex items-start gap-3 rounded-lg bg-warning-soft p-4">
        <Clock aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-warning" />
        <div className="flex flex-col gap-1">
          <p className="font-semibold">This estimate expired{v.expires_on ? ` on ${dayWords(v.expires_on)}` : ""}.</p>
          <p>
            Ask {v.business.name} for a new one.{call}
          </p>
        </div>
      </div>
    ) : null;

  return (
    <main className="mx-auto flex w-full max-w-[52rem] flex-col gap-6 px-4 py-6 sm:gap-8 sm:px-8 sm:py-10">
      <EstimateViewBeacon />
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
          <p className="text-sm">
            Status: <strong>{{ open: "Open", accepted: "Accepted", declined: "Declined", expired: "Expired" }[v.status] ?? "Open"}</strong>
          </p>
        </div>
      </header>

      {outcome}

      <div className="grid gap-6 sm:grid-cols-2">
        <section aria-labelledby="estimate-for" className="flex min-w-0 flex-col gap-1">
          <h2 id="estimate-for" className="text-sm font-medium text-muted-foreground">
            For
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
            </>
          ) : (
            <p>Not stated</p>
          )}
        </section>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm sm:justify-self-end">
          <dt className="text-muted-foreground">Issued</dt>
          <dd>{dayWords(v.issued_on)}</dd>
          <dt className="text-muted-foreground">Valid until</dt>
          <dd>{v.expires_on ? dayWords(v.expires_on) : "Not stated"}</dd>
        </dl>
      </div>

      <div className="overflow-x-auto">
        <table className="data-table w-full">
          <caption className="sr-only">What this estimate is for</caption>
          <thead>
            <tr>
              <th scope="col">Description</th>
              <th scope="col" className="num max-sm:hidden">
                Quantity
              </th>
              <th scope="col" className="num max-sm:hidden">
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
                <td className="break-words">
                  {line.description}
                  {line.quantity > 1 && (
                    <span className="block text-sm text-muted-foreground sm:hidden">
                      {line.quantity} × {formatMoney(line.unit_cents)}
                    </span>
                  )}
                </td>
                <td className="num max-sm:hidden">{line.quantity}</td>
                <td className="num max-sm:hidden">{formatMoney(line.unit_cents)}</td>
                <td className="num">{formatMoney(line.amount_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl aria-label="Totals" className="grid grid-cols-[auto_auto] justify-end gap-x-6 gap-y-1 text-sm">
        <dt>Subtotal</dt>
        <dd className="num">{formatMoney(m.subtotal_cents)}</dd>
        {m.discount_cents > 0 && (
          <>
            <dt>Discount{m.discount_bp !== null ? ` ${percentWords(m.discount_bp)}` : ""}</dt>
            <dd className="num">−{formatMoney(m.discount_cents)}</dd>
          </>
        )}
        {m.coupon_cents > 0 && (
          <>
            <dt>Coupon {m.coupon_code}</dt>
            <dd className="num">−{formatMoney(m.coupon_cents)}</dd>
          </>
        )}
        {m.taxes.map((tax) => (
          <Fragment key={tax.label}>
            <dt>
              {tax.label} {rateWords(tax.rate_ppm)}
              {m.tax_inclusive ? " (included)" : ""}
            </dt>
            <dd className="num">{formatMoney(tax.cents)}</dd>
          </Fragment>
        ))}
        <dt className="border-t pt-1.5 text-base font-semibold">Total</dt>
        <dd className="num border-t pt-1.5 text-base font-semibold">{formatMoney(v.total_cents)}</dd>
      </dl>

      {v.status === "open" && plan.length > 0 && (
        <section aria-labelledby="if-accepted" className="flex flex-col gap-2 rounded-lg border bg-card p-4 text-sm">
          <h2 id="if-accepted" className="font-medium">
            If you accept, you pay in {plan.length} payments
          </h2>
          <ol className="list-decimal pl-5">
            {plan.map((part, i) => (
              <li key={part.seq}>
                {i === 0 && v.split_plan?.deposit_bp ? (
                  <>
                    A deposit of <strong className="num">{formatMoney(part.amount_cents)}</strong> ({percentWords(v.split_plan.deposit_bp)}), due when you accept
                  </>
                ) : (
                  <>
                    <strong className="num">{formatMoney(part.amount_cents)}</strong> {i === 0 ? "due when you accept" : `${i * v.split_plan!.every_days} days later`}
                  </>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {v.terms && (
        <section aria-labelledby="terms" className="flex flex-col gap-1">
          <h2 id="terms" className="text-sm font-medium text-muted-foreground">
            Terms and notes
          </h2>
          <p className="text-sm break-words whitespace-pre-line">{v.terms}</p>
        </section>
      )}

      {v.status === "open" && (
        <section aria-labelledby="your-answer" className="flex flex-col gap-3 rounded-lg border bg-card p-5 shadow-sm">
          <h2 id="your-answer" className="section-title">
            Your answer
          </h2>
          <p className="text-sm">
            {plan.length > 0
              ? `Accepting makes your invoice, with the first payment due today. You can pay it on the next page.`
              : "Accepting makes your invoice. You can see and pay it on the next page."}
          </p>
          <form method="post" action={`/e/${token}/answer`}>
            <input type="hidden" name="choice" value="accept" />
            <button type="submit" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-primary px-6 text-base font-medium text-primary-foreground hover:bg-primary/90 sm:w-auto">
              <CircleCheck aria-hidden="true" className="size-5" />
              Accept the estimate
            </button>
          </form>
          <details className="group">
            <summary className="flex min-h-10 w-fit cursor-pointer items-center text-sm font-medium underline underline-offset-3">Decline it</summary>
            <form method="post" action={`/e/${token}/answer`} className="mt-2 flex flex-col gap-2">
              <input type="hidden" name="choice" value="decline" />
              <label htmlFor="decline-reason" className="text-sm font-medium">
                Tell {v.business.name} why (optional)
              </label>
              <textarea id="decline-reason" name="reason" maxLength={500} rows={3} aria-describedby="decline-reason-hint" className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm" />
              <p id="decline-reason-hint" className="text-sm text-muted-foreground">
                500 characters at most.
              </p>
              <button type="submit" className="inline-flex min-h-10 w-fit items-center justify-center rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
                Decline the estimate
              </button>
            </form>
          </details>
        </section>
      )}
    </main>
  );
}
