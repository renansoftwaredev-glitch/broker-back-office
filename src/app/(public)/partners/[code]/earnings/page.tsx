import { Download, TriangleAlert, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LineWord } from "@/components/partners/line-word";
import { PortalFrame } from "@/components/partners/portal-frame";
import { control } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import { partnerPath } from "@/lib/partners/auth";
import { lineName, methodWord } from "@/lib/partners/commissions";
import { partnerEarnings, statementMonth } from "@/lib/partners/earnings";
import { cookieToken, programByCode, readSession, signInPath } from "@/lib/partners/portal";
import { localDate } from "@/lib/time";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: { absolute: "Earnings" }, robots: { index: false, follow: false } };

// A YYYY-MM-DD day as "Oct 12, 2026" (a calendar day: no time zone shift)
const day = (ymd: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${ymd}T00:00:00Z`));
const monthName = (ym: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));

// The last 24 months, newest first, from the client's own today
function recentMonths(today: string): string[] {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return Array.from({ length: 24 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

// "Earnings" (Task 94d; spec §11.4; mockups mock-partner-earnings, mock-partner-earnings-empty): what the signed-in partner earned, each line's
// word, what is waiting to be paid and what was paid this year, a statement by month (printable, and as a spreadsheet), and the payments
// recorded. Amounts and words only, from partner_earnings_read (the session's own partner; never a rate, a fee, a base or a deal value).
// Only for a partner who earns commission; any other is sent home.
export default async function EarningsPage({ params, searchParams }: PageProps<"/partners/[code]/earnings">) {
  const { code } = await params;
  const month = statementMonth((await searchParams).month);
  const program = (await programByCode(code)) ?? notFound();
  const session = await readSession(code);
  if (!session) redirect(signInPath(code));
  if (!session.earns) redirect(partnerPath(code));
  const earnings = await partnerEarnings(code, await cookieToken(), month);
  if (!earnings) redirect(signInPath(code));
  const today = localDate(new Date(), program.timezone);
  const csv = partnerPath(code, `/earnings/statement${month ? `?month=${month}` : ""}`);

  return (
    <PortalFrame brand={await getBrand()} code={code} current="earnings" program={program.name} person={session.person} earns signOut={{ action: partnerPath(code, "/sign-out"), csrf: session.csrf }}>
      <div className="flex max-w-[62ch] flex-col gap-1">
        <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">Earnings</h1>
        <p className="text-[0.9375rem] leading-6 text-muted-foreground">{`What you earn for each business you refer, once we are paid for it. ${program.name} pays you by check or bank transfer.`}</p>
      </div>
      {!earnings.ready && (
        <p className="mt-5 flex flex-wrap items-start gap-x-2 gap-y-1 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning print:hidden">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {"Before we can pay you, sign your partner agreement and your W-9 and give your taxpayer ID. "}
            <Link href={partnerPath(code, "/documents")} className="inline-flex min-h-6 items-center font-medium underline underline-offset-4">
              Open your documents
            </Link>
          </span>
        </p>
      )}
      <dl aria-label="Your totals" className="card mt-6 flex flex-wrap gap-x-10 gap-y-3 px-5 py-4">
        <div className="flex flex-col gap-0.5">
          <dt className="meta">Waiting to be paid</dt>
          <dd className="text-xl font-semibold tabular-nums">{formatMoney(earnings.owed_cents)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="meta">{`Paid to you in ${today.slice(0, 4)}`}</dt>
          <dd className="text-xl font-semibold tabular-nums">{formatMoney(earnings.paid_year_cents)}</dd>
        </div>
      </dl>

      <section aria-labelledby="statement-heading" className="card mt-6 flex flex-col gap-4 p-5 md:p-6">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <h2 id="statement-heading" className="section-title">
            {month ? `Statement for ${monthName(month)}` : "Statement"}
          </h2>
          <div className="flex flex-wrap items-end gap-2 print:hidden">
            <form method="get" action={partnerPath(code, "/earnings")} className="flex items-end gap-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="month" className="text-sm font-medium">
                  Month
                </label>
                <select id="month" name="month" defaultValue={month ?? ""} className={`h-10 min-w-40 ${control}`}>
                  <option value="">All months</option>
                  {recentMonths(today).map((m) => (
                    <option key={m} value={m}>
                      {monthName(m)}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className={buttonVariants({ variant: "outline" }) + " min-h-10"}>
                Show
              </button>
            </form>
            <a href={csv} className={buttonVariants({ variant: "outline" }) + " min-h-10"}>
              <Download aria-hidden="true" />
              Download CSV
            </a>
          </div>
        </div>
        {earnings.lines.length === 0 ? (
          <div className="flex flex-col items-start gap-2 py-4">
            <span className="mb-2 flex size-11 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <Wallet aria-hidden="true" className="size-5" />
            </span>
            <p className="text-base font-semibold">{month ? "Nothing in this month" : "No earnings yet"}</p>
            <p className="max-w-[52ch] text-muted-foreground">When we are paid for a business you referred, what you earn shows here with its status.</p>
          </div>
        ) : (
          <div className="rounded-lg border">
            <table className="data-table hidden md:table">
              <caption className="sr-only">{month ? `Your earnings for ${monthName(month)}` : "Your earnings, all months"}</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Business</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="text-right">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {earnings.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap text-muted-foreground tabular-nums">{day(l.date)}</td>
                    <th scope="row" className="font-medium">
                      {lineName(l)}
                    </th>
                    <td>
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <LineWord line={l} who="partner" />
                        {l.paid_on && <span className="meta tabular-nums">{day(l.paid_on)}</span>}
                      </span>
                    </td>
                    <td className={`text-right font-medium whitespace-nowrap tabular-nums ${l.amount_cents < 0 ? "text-destructive" : ""}`}>{formatMoney(l.amount_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul aria-label="Your earnings" className="divide-y md:hidden">
              {earnings.lines.map((l, i) => (
                <li key={i} className="flex flex-col gap-1.5 px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 font-medium">{lineName(l)}</span>
                    <span className={`font-medium whitespace-nowrap tabular-nums ${l.amount_cents < 0 ? "text-destructive" : ""}`}>{formatMoney(l.amount_cents)}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="meta tabular-nums">{day(l.date)}</span>
                    <LineWord line={l} who="partner" />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="meta max-w-[70ch]">
          In review: we are checking it. Approved: it will be in your next payment. Reversed: the payment for that business was returned, so the earlier amount comes off.
        </p>
      </section>

      <section aria-labelledby="payments-heading" className="card mt-6 flex flex-col gap-4 p-5 md:p-6">
        <h2 id="payments-heading" className="section-title">
          Payments to you
        </h2>
        {earnings.payouts.length === 0 ? (
          <p className="meta">{month ? "No payment in this month." : "No payments yet."}</p>
        ) : (
          <ul aria-label="Payments to you" className="divide-y rounded-lg border">
            {earnings.payouts.map((p, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3">
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{methodWord(p.method)}</span>
                  <span className="meta tabular-nums">{day(p.paid_on)}</span>
                </div>
                <span className="font-medium tabular-nums">{formatMoney(p.total_cents)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PortalFrame>
  );
}
