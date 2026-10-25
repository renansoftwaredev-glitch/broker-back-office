import type { Metadata } from "next";
import { BookingFlow } from "@/components/booking/booking-flow";
import { BusinessBar } from "@/components/booking/business-bar";
import { LinkExpired } from "@/components/booking/link-state";
import { bookingView, loadStamp, onceView, pageMonth, serviceOf } from "@/lib/booking/server";
import { consentWords, isZone } from "@/lib/booking/words";

export const metadata: Metadata = { title: { absolute: "Book a time" }, robots: { index: false, follow: false } };

// /b/t/<token> (Task R5b-3, D12): a one-time link a team member made from Settings, Calendars or a record's Book dialog. It books its
// calendar exactly as the calendar's own page does, once, within 7 days [A]; the booking spends it (booking_page_book). Unknown, used, out
// of date or its calendar turned off: the one "This link has expired" page, with the business's Call button when the link is its own.
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function OnceLinkPage({ params, searchParams }: PageProps<"/b/t/[token]">) {
  const { token } = await params;
  const query = await searchParams;
  const once = await onceView(token);
  const view = once?.state === "open" ? await bookingView(once.client, once.calendar) : null;
  if (!once || !view) return <LinkExpired business={once?.business} phone={once?.phone} />;
  const asked = first(query.tz);
  const zone = isZone(asked) ? asked : view.timezone;
  const shown = await pageMonth(view, zone, first(query.month));
  return (
    <>
      <BusinessBar business={view.business} phone={view.phone} logoUrl={view.logoUrl} />
      <BookingFlow
        link={{ client: once.client, calendar: once.calendar, once: token }}
        service={serviceOf(view)}
        {...shown}
        zone={zone}
        zoneAsked={isZone(asked)}
        stamp={loadStamp(view.calendarId) ?? ""}
        consent={consentWords(view.business, view.statusOnly)}
      />
    </>
  );
}
