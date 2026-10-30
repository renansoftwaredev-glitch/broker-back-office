import { CalendarX, CircleCheck, Clock, Undo2 } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CallButton, LinkCard, LinkExpired } from "@/components/booking/link-state";
import { PayConfirming, PayForm } from "@/components/booking/pay-form";
import { buttonVariants } from "@/components/ui/button";
import { payView, type PayView } from "@/lib/booking/pay";
import { BOOKING_WORDS, PAY_WORDS, priceAmount, refundRule, spanTimes, zoneTitle } from "@/lib/booking/words";
import { clock, dayLong } from "@/lib/calendars/board";
import { localDate } from "@/lib/time";

export const metadata: Metadata = { title: { absolute: "Your booking" }, robots: { index: false, follow: false } };

// /b/pay/<token> (Task R5d-1, D19): a paid booking's own page. Pending payment: the time held and until when, what is due now and after the
// visit, the cancel rule, and "Pay $25 now" (the provider's hosted page; back from it, the page waits for the payment by itself). Then it
// says how the booking stands: booked, released, refunded, or cancelled with the deposit kept; back from the provider after the hold ended,
// it waits for the payment and offers no new booking (I3). A token that is not genuine
// or of no booking: "This link has expired" (one page, no oracle). Opening it changes nothing.
export default async function PayPage({ params, searchParams }: PageProps<"/b/pay/[token]">) {
  const { token } = await params;
  const back = (await searchParams).back === "1";
  const found = await payView(token);
  if (!found) return <LinkExpired />;
  const v = found.view;
  const day = dayLong(localDate(new Date(v.startsAt), v.timeZone));
  const facts = (
    <dl className="flex w-full flex-col rounded-lg border">
      <Row term={BOOKING_WORDS.whenLabel}>
        {day}
        <br />
        {spanTimes(v.startsAt, v.endsAt, v.timeZone)}
        <span className="meta block font-normal">{zoneTitle(v.timeZone)}</span>
      </Row>
      <Row term={BOOKING_WORDS.whatLabel}>{`${v.title} with ${v.business}`}</Row>
      {v.state === "pending" && (
        <>
          <Row term={PAY_WORDS.dueNow}>{priceAmount(v.depositCents)}</Row>
          {v.balanceCents > 0 && <Row term={PAY_WORDS.afterVisit}>{priceAmount(v.balanceCents)}</Row>}
          <Row term={PAY_WORDS.cancelRule}>
            <span className="font-normal">{refundRule(v.changeHours)}</span>
          </Row>
        </>
      )}
    </dl>
  );
  const call = v.phone && <CallButton business={v.business} phone={v.phone} />;

  if (v.state === "pending")
    return (
      <Card icon={<Clock aria-hidden="true" className="size-5" />} title={PAY_WORDS.pendingTitle}>
        <p className="text-[0.9375rem] leading-6">
          {v.holdUntil ? PAY_WORDS.holding(`${day} at ${clock(v.startsAt, v.timeZone)}`, clock(v.holdUntil, v.timeZone)) : PAY_WORDS.asked(v.business)}
        </p>
        {facts}
        {back && <PayConfirming />}
        <PayForm token={token} label={PAY_WORDS.pay(priceAmount(v.depositCents)!)} />
        {call}
      </Card>
    );
  if (v.state === "paid")
    return (
      <Card icon={<CircleCheck aria-hidden="true" className="size-5" />} title={PAY_WORDS.paidTitle} tone="success">
        <p className="text-[0.9375rem] leading-6">{PAY_WORDS.paidText(v.business)}</p>
        {facts}
        {v.balanceCents > 0 && <p className="text-[0.9375rem] leading-6 text-muted-foreground">{PAY_WORDS.balanceAfter(priceAmount(v.balanceCents)!)}</p>}
        {call}
      </Card>
    );
  // I3: back from the payment page after the hold ended (released, or cancelled before it was paid): the payment may still be on its way,
  // so the page waits for it by itself, says so, and offers no new booking (never "nothing charged" beside a Book button)
  if (back && (v.state === "expired" || v.state === "void"))
    return (
      <Card icon={<Clock aria-hidden="true" className="size-5" />} title={PAY_WORDS.backTitle}>
        <p className="text-[0.9375rem] leading-6">{PAY_WORDS.backText}</p>
        {facts}
        <PayConfirming late={PAY_WORDS.backLate} />
        {call}
      </Card>
    );
  const [title, words] = closedWords(v);
  return (
    <Card icon={v.state === "refund_due" || v.state === "refunded" ? <Undo2 aria-hidden="true" className="size-5" /> : <CalendarX aria-hidden="true" className="size-5" />} title={title}>
      <p className="text-[0.9375rem] leading-6 text-muted-foreground">{words}</p>
      {facts}
      {v.bookAgain && (v.state === "expired" || v.refundReason === "late") && (
        <a href={v.bookAgain} className={`${buttonVariants({ size: "lg" })} min-h-11 w-full text-base`}>
          {PAY_WORDS.bookAgain}
        </a>
      )}
      {call}
    </Card>
  );
}

function closedWords(v: PayView): [string, string] {
  if (v.state === "expired") return [PAY_WORDS.expiredTitle, PAY_WORDS.expiredText];
  if (v.state === "void") return [PAY_WORDS.voidTitle, PAY_WORDS.voidText];
  if (v.state === "kept") return [PAY_WORDS.cancelledTitle, PAY_WORDS.kept];
  if (v.refundReason === "late") return v.state === "refunded" ? [PAY_WORDS.lateDoneTitle, PAY_WORDS.lateDone] : [PAY_WORDS.lateTitle, PAY_WORDS.lateText];
  return [PAY_WORDS.cancelledTitle, v.state === "refunded" ? PAY_WORDS.refunded : PAY_WORDS.refunding];
}

function Card({ icon, title, tone, children }: { icon: ReactNode; title: string; tone?: "success"; children: ReactNode }) {
  return (
    <LinkCard>
      <span className={`flex size-11 items-center justify-center rounded-full ${tone === "success" ? "bg-success-soft text-success" : "bg-secondary text-muted-foreground"}`}>
        {icon}
      </span>
      <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{title}</h1>
      {children}
    </LinkCard>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 border-t px-3.5 py-3 first:border-t-0">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="font-medium tabular-nums [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
