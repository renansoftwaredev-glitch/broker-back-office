import { CircleCheck, Download, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { CatchUpButton, LineButtons, PayoutForm, RuleForm, VoidPayoutButton } from "@/components/funding/commission-forms";
import { LineWord } from "@/components/partners/line-word";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { control } from "@/components/text-field";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { plural } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { firstPerson, lineName, methodWord, onFileWords, type OnFile, paidWithoutLine, rateWords } from "@/lib/partners/commissions";
import { Collapsible } from "@/components/collapsible";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Commissions" };

const INTRO = "What partners earn when a fee from their referral is paid. Approve each line, then record the payouts you make by check or bank transfer. Partners see amounts only, never the rate or the fee.";
const day = (ymd: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${ymd.slice(0, 10)}T00:00:00Z`));

// Partner commissions and payouts, staff side (Task 94d; spec §11.4; mockup mock-staff-commissions): lines to approve, approved lines ready to
// pay per partner (held until the documents are on file: partner_documents_on_file), payouts recorded, the program rate and the year-end
// report. Money holders only (EN10; the tables' policies and the definers say the same); anyone else reads one line saying so. Task 98-3
// (92-7 carry): every list is a data list, a table on a wide screen and stacked rows on a phone.
export default async function CommissionsPage({ params, searchParams }: PageProps<"/clients/[clientId]/funding/partners/commissions">) {
  const client = await getClient(parseId((await params).clientId));
  const paidId = Number((await searchParams).paid); // a payout just recorded (PayoutForm), said in a status line
  if (client.pack_key !== "funding") notFound();
  const powers = await getClientPowers(client.id);
  const back = { href: `/clients/${client.id}/funding/partners`, label: "Partners" };
  if (!powers.money) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader back={back} title="Commissions" intro={INTRO} />
        <p className="card max-w-3xl p-5 text-sm">Commissions are shown to owners, admins and staff with the money permission.</p>
      </div>
    );
  }
  const supabase = await createServerSupabase();
  const today = localDate(new Date(), client.timezone);
  const year = today.slice(0, 4);
  const [ruleRow, lineRows, partnerRows, onFileRows, payoutRows, yearRows, referralRows, feeRows, liveRows, voidRows, paidRow] = await Promise.all([
    supabase.from("commission_rules").select("kind, rate_bp, flat_cents").eq("client_id", client.id).is("partner_id", null).maybeSingle(),
    supabase
      .from("commission_lines")
      .select("id, created_at, kind, amount_cents, status, note, partner_id, opportunity_id, partners(name), referrals(business_name)")
      .eq("client_id", client.id)
      .in("status", ["pending", "approved"])
      .order("created_at")
      .limit(500),
    supabase.from("partners").select("id, name, earns_commission, partner_users(id, email)").eq("client_id", client.id).order("name"),
    supabase.rpc("partner_documents_on_file", { p_client_id: client.id }),
    supabase
      .from("payouts")
      .select("id, paid_on, method, reference, total_cents, voided_at, void_reason, partners(name), commission_lines(count)")
      .eq("client_id", client.id)
      .order("paid_on", { ascending: false })
      .order("id", { ascending: false })
      .limit(50),
    // a voided payout counts in no paid total (fix round 1, I1)
    supabase.from("payouts").select("total_cents").eq("client_id", client.id).is("voided_at", null).gte("paid_on", `${year}-01-01`).lte("paid_on", `${year}-12-31`),
    // fix round 1 (I2): referrals that gave credit for a deal whose fee is paid, and the referrals that already have a live earned line
    supabase.from("referrals").select("id, business_name, partner_id, opportunity_id").eq("client_id", client.id).in("outcome", ["created", "claim_approved"]).not("opportunity_id", "is", null).limit(1000),
    supabase.from("deal_fees").select("opportunity_id").eq("client_id", client.id).eq("status", "paid").limit(1000),
    supabase.from("commission_lines").select("referral_id").eq("client_id", client.id).eq("kind", "earned").neq("status", "void").limit(5000),
    // Task 92-7 (C55): earned lines staff cancelled, with their reason
    supabase.from("commission_lines").select("referral_id, void_reason, created_at").eq("client_id", client.id).eq("kind", "earned").eq("status", "void").limit(5000),
    // Task 92-7 (C54): the payout just recorded, wherever it falls in the list
    Number.isSafeInteger(paidId) && paidId > 0
      ? supabase.from("payouts").select("total_cents, voided_at, partners(name)").eq("client_id", client.id).eq("id", paidId).maybeSingle()
      : null,
  ]);
  const rule = row(ruleRow, "load the program rate");
  const lines = rows(lineRows, "load the commission lines");
  const partners = rows(partnerRows, "load the partners");
  const onFile = new Map(rows(onFileRows, "load the partners' documents").map((f) => [f.partner_id, f as OnFile]));
  const payouts = rows(payoutRows, "load the payouts");
  const paidThisYear = rows(yearRows, "load this year's payouts").reduce((sum, p) => sum + p.total_cents, 0);
  const pending = lines.filter((l) => l.status === "pending");
  const ready = partners
    .map((p) => ({ ...p, lines: lines.filter((l) => l.status === "approved" && l.partner_id === p.id) }))
    .filter((p) => p.lines.length > 0);
  const sum = (ls: { amount_cents: number }[]) => ls.reduce((s, l) => s + l.amount_cents, 0);
  const business = (l: (typeof lines)[number]) => lineName({ kind: l.kind, business: l.referrals?.business_name ?? null });
  const paid = paidRow ? row(paidRow, "load the payout") : null;
  const justPaid = paid && !paid.voided_at ? paid : null; // a payout voided since says nothing (re-review n1)
  // paid fees of an earning partner's referral with no live line: a claim credited later or Earns commission switched on later; a line staff
  // cancelled is set apart with its reason (catch-up, fix round 1; Task 92-7, C55)
  const earning = new Map(partners.filter((p) => p.earns_commission).map((p) => [p.id, p.name]));
  const { open: missing, cancelled } = paidWithoutLine(
    rows(referralRows, "load the referrals"),
    new Set(earning.keys()),
    new Set(rows(feeRows, "load the paid fees").map((f) => f.opportunity_id)),
    new Set(rows(liveRows, "load the lines").map((l) => l.referral_id)),
    rows(voidRows, "load the cancelled lines"),
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={back}
        title="Commissions"
        intro={INTRO}
        actions={
          <a href="#year-end" className={buttonVariants({ variant: "outline" })}>
            <Download aria-hidden="true" />
            Year-end report
          </a>
        }
      />
      <div className="flex max-w-6xl flex-col gap-6">
        <p role="status" className={justPaid ? "flex items-start gap-2 rounded-lg bg-success-soft px-4 py-3 text-sm text-success" : "sr-only"}>
          {justPaid && <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
          {justPaid ? `Payout of ${formatMoney(justPaid.total_cents)} to ${justPaid.partners.name} recorded.` : ""}
        </p>
        <section aria-labelledby="approve-heading" className="card flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="approve-heading" className="section-title">
              To approve
            </h2>
            {pending.length > 0 && <p className="meta tabular-nums">{`${plural(pending.length, "line")} · ${formatMoney(sum(pending))}`}</p>}
          </div>
          {pending.length === 0 ? (
            <p className="meta">Nothing to approve. A line appears here when a fee from a partner&apos;s referral is paid.</p>
          ) : (
            <DataList
              bare
              className="rounded-lg border"
              caption="Lines to approve"
              rows={pending}
              rowKey={(l) => l.id}
              columns={[
                {
                  header: "Line",
                  phone: "title",
                  className: "[overflow-wrap:anywhere]",
                  cell: (l) => (
                    <span className="flex flex-col">
                      {l.opportunity_id ? (
                        <AppLink href={`/clients/${client.id}/opportunities/${l.opportunity_id}`} className="font-medium">
                          {business(l)}
                        </AppLink>
                      ) : (
                        <span className="font-medium">{business(l)}</span>
                      )}
                      {l.note && <span className="meta font-normal">{`Why: ${l.note}`}</span>}
                    </span>
                  ),
                },
                {
                  header: "Partner",
                  phone: "meta",
                  cell: (l) => (
                    <>
                      <Link href={`/clients/${client.id}/funding/partners/${l.partner_id}`} className="underline-offset-4 hover:underline">
                        {l.partners.name}
                      </Link>
                      <span className="font-normal text-muted-foreground">{` · ${day(localDate(new Date(l.created_at), client.timezone))}`}</span>
                    </>
                  ),
                },
                { header: "Status", phone: "meta", cell: (l) => <LineWord line={l} who="staff" /> },
                {
                  header: "Amount",
                  phone: "aside",
                  num: true,
                  cell: (l) => <span className={`font-medium whitespace-nowrap ${l.amount_cents < 0 ? "text-destructive" : ""}`}>{formatMoney(l.amount_cents)}</span>,
                },
                {
                  header: <span className="sr-only">Actions</span>,
                  phone: "below",
                  cell: (l) => (
                    <LineButtons
                      clientId={client.id}
                      lineId={l.id}
                      label={l.kind === "adjustment" ? `${l.partners.name}'s adjustment` : `${l.partners.name}'s line for ${business(l)}`}
                      amount={formatMoney(l.amount_cents)}
                    />
                  ),
                },
              ]}
            />
          )}
          <p className="meta">
            If a fee changes after it is paid, or is partly refunded, add an adjustment on the partner&apos;s page. If it is refunded in full, void the fee on the deal: a paid line then gets a reversal.
          </p>
        </section>

        {(missing.length > 0 || cancelled.length > 0) && (
          <section aria-labelledby="missing-heading" className="card flex flex-col gap-4 p-5">
            <div className="flex flex-col gap-1">
              <h2 id="missing-heading" className="section-title">
                Paid fees with no commission line
              </h2>
              {missing.length > 0 && (
                <p className="meta max-w-[70ch]">
                  The fee was paid before the partner got credit or before Earns commission was switched to Yes. Add the line at today&apos;s rate if they should earn it.
                </p>
              )}
            </div>
            {missing.length > 0 && (
              <DataList
                bare
                className="rounded-lg border"
                caption="Paid fees with no commission line"
                rows={missing}
                rowKey={(r) => r.id}
                columns={[
                  {
                    header: "Business",
                    phone: "title",
                    className: "[overflow-wrap:anywhere]",
                    cell: (r) => <AppLink href={`/clients/${client.id}/opportunities/${r.opportunity_id}`} className="font-medium">{r.business_name}</AppLink>,
                  },
                  { header: "Partner", phone: "meta", cell: (r) => earning.get(r.partner_id) },
                  {
                    header: <span className="sr-only">Actions</span>,
                    phone: "below",
                    cell: (r) => <CatchUpButton clientId={client.id} referralId={r.id} label={`${earning.get(r.partner_id)}'s line for ${r.business_name}`} />,
                  },
                ]}
              />
            )}
            {cancelled.length > 0 && (
              <Collapsible title={`Lines your team cancelled (${cancelled.length})`} flat>
                <DataList
                  bare
                  className="rounded-lg border"
                  caption="Lines your team cancelled"
                  rows={cancelled}
                  rowKey={(r) => r.id}
                  columns={[
                    {
                      header: "Business",
                      phone: "title",
                      className: "[overflow-wrap:anywhere]",
                      cell: (r) => <AppLink href={`/clients/${client.id}/opportunities/${r.opportunity_id}`} className="font-medium">{r.business_name}</AppLink>,
                    },
                    { header: "Partner", phone: "meta", cell: (r) => earning.get(r.partner_id) },
                    { header: "Why", phone: "below", className: "[overflow-wrap:anywhere]", cell: (r) => <span className="text-muted-foreground">{`Cancelled: ${r.reason}`}</span> },
                    {
                      header: <span className="sr-only">Actions</span>,
                      phone: "below",
                      cell: (r) => <CatchUpButton clientId={client.id} referralId={r.id} label={`${earning.get(r.partner_id)}'s line for ${r.business_name}`} />,
                    },
                  ]}
                />
              </Collapsible>
            )}
          </section>
        )}

        <section aria-labelledby="pay-heading" className="card flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="pay-heading" className="section-title">
              Ready to pay
            </h2>
            {ready.length > 0 && <p className="meta tabular-nums">{`${plural(ready.length, "partner")} · ${formatMoney(sum(ready.flatMap((p) => p.lines)))}`}</p>}
          </div>
          {ready.length === 0 ? (
            <p className="meta">Nothing to pay. Approved lines wait here until you record a payout.</p>
          ) : (
            ready.map((p) => {
              const docs = onFileWords(onFile.get(p.id), p.earns_commission);
              const total = sum(p.lines);
              return (
                <div key={p.id} className="overflow-hidden rounded-lg border">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-muted/50 px-4 py-3">
                    <Link href={`/clients/${client.id}/funding/partners/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                      {p.name}
                    </Link>
                    <span className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium ${docs.ready ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
                      {docs.ready ? <CircleCheck aria-hidden="true" className="size-3.5" /> : <TriangleAlert aria-hidden="true" className="size-3.5" />}
                      {docs.words}
                    </span>
                  </div>
                  <DataList
                    bare
                    caption={`Approved lines for ${p.name}`}
                    rows={p.lines}
                    rowKey={(l) => l.id}
                    columns={[
                      { header: "Line", phone: "title", className: "font-normal [overflow-wrap:anywhere]", cell: (l) => business(l) },
                      { header: "Added", phone: "meta", className: "tabular-nums whitespace-nowrap", cell: (l) => day(localDate(new Date(l.created_at), client.timezone)) },
                      {
                        header: "Amount",
                        phone: "aside",
                        num: true,
                        cell: (l) => <span className={`font-medium ${l.amount_cents < 0 ? "text-destructive" : ""}`}>{formatMoney(l.amount_cents)}</span>,
                      },
                    ]}
                  />
                  {docs.ready && total > 0 ? (
                    <PayoutForm clientId={client.id} partnerId={p.id} partner={p.name} lineIds={p.lines.map((l) => l.id)} totalCents={total} today={today} />
                  ) : (
                    <p className="flex items-start gap-2 border-t bg-warning-soft px-4 py-3 text-sm text-warning">
                      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                      <span>
                        {total <= 0
                          ? "The approved lines add up to nothing to pay yet. They go in the next payout once more is earned."
                          : `A payout needs the partner agreement with commission and a W-9, both signed by ${firstPerson(p.partner_users)?.email ?? "the person who signs in"}, and the taxpayer ID they gave. `}
                        {total > 0 && (
                          <Link href={`/clients/${client.id}/funding/partners/${p.id}#documents`} className="font-medium underline underline-offset-2">
                            {`Open ${p.name}'s documents`}
                          </Link>
                        )}
                      </span>
                    </p>
                  )}
                </div>
              );
            })
          )}
        </section>

        <section aria-labelledby="payouts-heading" className="card flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="payouts-heading" className="section-title">
              Payouts
            </h2>
            <p className="meta tabular-nums">{`Paid in ${year}: ${formatMoney(paidThisYear)}`}</p>
          </div>
          {payouts.length === 0 ? (
            <p className="meta">No payouts recorded yet.</p>
          ) : (
            <DataList
              bare
              className="rounded-lg border"
              caption="Payouts"
              rows={payouts}
              rowKey={(p) => p.id}
              columns={[
                { header: "Partner", phone: "title", className: "[overflow-wrap:anywhere]", cell: (p) => p.partners.name },
                {
                  header: "Paid",
                  phone: "meta",
                  className: "tabular-nums [overflow-wrap:anywhere]",
                  cell: (p) => (
                    <span className="flex flex-col">
                      {[day(p.paid_on), methodWord(p.method), p.reference, p.voided_at ? null : plural(p.commission_lines[0]?.count ?? 0, "line")].filter(Boolean).join(" · ")}
                      {p.voided_at && <span className="meta font-normal">{`Voided ${day(localDate(new Date(p.voided_at), client.timezone))}: ${p.void_reason}`}</span>}
                    </span>
                  ),
                },
                {
                  header: "Amount",
                  phone: "aside",
                  num: true,
                  cell: (p) => <span className={`font-medium ${p.voided_at ? "text-muted-foreground line-through" : ""}`}>{formatMoney(p.total_cents)}</span>,
                },
                {
                  header: <span className="sr-only">Actions</span>,
                  phone: "below",
                  cell: (p) =>
                    p.voided_at ? (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-secondary px-2 text-xs font-medium text-muted-foreground">Voided</span>
                    ) : (
                      <VoidPayoutButton clientId={client.id} payoutId={p.id} label={`${formatMoney(p.total_cents)} payout to ${p.partners.name}`} />
                    ),
                },
              ]}
            />
          )}
        </section>

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <section aria-labelledby="rate-heading" className="card flex flex-col gap-3 p-5">
            <h2 id="rate-heading" className="section-title">
              Program rate
            </h2>
            <p className="text-sm">
              {"Now: "}
              <span className="font-medium">{rateWords(rule)}</span>
            </p>
            <p className="meta">What each partner who earns commission gets when a fee from their referral is paid, unless their own page sets a different rate. A change counts for fees paid from now on.</p>
            <RuleForm clientId={client.id} partnerId={null} rule={rule} />
          </section>
          <section id="year-end" aria-labelledby="year-heading" className="card flex scroll-mt-20 flex-col gap-3 p-5">
            <h2 id="year-heading" className="section-title">
              Year-end report
            </h2>
            <p className="meta">The total paid to each partner in a year, with whether a taxpayer ID is on file, as a spreadsheet (CSV) for your tax filings.</p>
            <form method="get" action={`/clients/${client.id}/funding/partners/commissions/year-end`} className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="year" className="text-sm font-medium">
                  Year
                </label>
                <select id="year" name="year" defaultValue={year} className={`h-9 min-w-28 ${control}`}>
                  {[0, 1, 2, 3].map((i) => {
                    const y = String(Number(year) - i);
                    return (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    );
                  })}
                </select>
              </div>
              <button type="submit" className={buttonVariants({ variant: "outline" })}>
                <Download aria-hidden="true" />
                Download CSV
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
