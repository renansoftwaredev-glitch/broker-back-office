import type { Metadata } from "next";
import { BookingFlow } from "@/components/booking/booking-flow";
import { BusinessBar } from "@/components/booking/business-bar";
import { ChangeClosed, LinkExpired } from "@/components/booking/link-state";
import { bookingView, changeView, pageMonth, serviceOf } from "@/lib/booking/server";
import { BOOKING_WORDS, changePaths, consentWords, isZone, whenWords, zoneTitle } from "@/lib/booking/words";

export const metadata: Metadata = { title: { absolute: "Reschedule your booking" }, robots: { index: false, follow: false } };

// /b/reschedule/<token> (Task R5b-3, D18): the booking's own link (the booked step and its messages). Opening it changes nothing; the same
// month and times as the booking page, in the booker's zone (changeable to look), then "Move my booking to …" posts (booking_change_move
// re-checks the policy and the time). Past the calendar's window, or turned off: its message and the business's Call button. A booking
// that is over, cancelled, or a token nobody holds: the one "This link has expired" page.
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function ReschedulePage({ params, searchParams }: PageProps<"/b/reschedule/[token]">) {
  const { token } = await params;
  const query = await searchParams;
  const v = await changeView(token);
  if (!v || v.reschedule === "expired") return <LinkExpired business={v?.business} phone={v?.phone} />;
  const cancel = v.cancel === "open" ? changePaths(token).cancel : null;
  const view = v.reschedule === "open" && v.client && v.calendar ? await bookingView(v.client, v.calendar) : null;
  if (!view || !v.client || !v.calendar)
    return (
      <ChangeClosed business={v.business} phone={v.phone} message={v.message} when={`${v.title}, ${whenWords(v.startsAt, v.timeZone)} (${zoneTitle(v.timeZone)}), with ${v.business}.`}>
        {cancel && <a href={cancel} className="rounded px-0.5 text-sm font-medium underline underline-offset-4">{BOOKING_WORDS.cancelInstead}</a>}
      </ChangeClosed>
    );
  const asked = first(query.tz);
  const zone = isZone(asked) ? asked : v.timeZone; // the booker's own zone, kept
  const shown = await pageMonth(view, zone, first(query.month), token);
  return (
    <>
      <BusinessBar business={view.business} phone={view.phone} logoUrl={view.logoUrl} />
      <BookingFlow
        link={{ client: v.client, calendar: v.calendar }}
        service={serviceOf(view)}
        {...shown}
        zone={zone}
        zoneAsked
        stamp=""
        consent={consentWords(view.business, view.statusOnly)}
        change={{ token, startsAt: v.startsAt, endsAt: v.endsAt, cancelHref: cancel }}
      />
    </>
  );
}
