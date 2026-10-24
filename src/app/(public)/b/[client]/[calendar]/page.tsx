import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookingFlow } from "@/components/booking/booking-flow";
import { BusinessBar } from "@/components/booking/business-bar";
import { bookingView, loadStamp, pageMonth } from "@/lib/booking/server";
import { consentWords, isZone } from "@/lib/booking/words";

// /b/<client>/<calendar> (Task R5b-2; spec R5b; the approved mockup design/mocks/r5/booking-page.html): a customer picks a day and a time
// in their own zone (detected in the browser, shown and changeable: ?tz=), gives their details and books. No sign-in; the calendar is read
// through booking_page_view (service role), and every other link reads the same "not available" page (no oracle). The month (?month=) is
// read fresh on every visit, nothing is kept by a cache (no-store), and the booking re-checks the time.

export async function generateMetadata({ params }: PageProps<"/b/[client]/[calendar]">): Promise<Metadata> {
  const { client, calendar } = await params;
  const view = (await bookingView(client, calendar)) ?? notFound();
  return {
    title: { absolute: `Book ${view.name} · ${view.business}` },
    description: `Book ${view.name} with ${view.business}.`,
    robots: view.searchListed ? { index: true, follow: true } : { index: false, follow: false },
  };
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function BookingPage({ params, searchParams }: PageProps<"/b/[client]/[calendar]">) {
  const { client, calendar } = await params;
  const query = await searchParams;
  const view = (await bookingView(client, calendar)) ?? notFound();
  const asked = first(query.tz);
  const zone = isZone(asked) ? asked : view.timezone;
  const shown = await pageMonth(view, zone, first(query.month));
  return (
    <>
      <BusinessBar business={view.business} phone={view.phone} logoUrl={view.logoUrl} />
      <BookingFlow
        link={{ client, calendar }}
        service={{
          name: view.name, description: view.description, durationMin: view.durationMin, priceCents: view.priceCents, locationKind: view.locationKind,
          locationText: view.locationText, business: view.business, phone: view.phone, questions: view.questions, startedLeads: view.startedLeads,
          confirmNewBookers: view.confirmNewBookers,
        }}
        {...shown}
        zone={zone}
        zoneAsked={isZone(asked)}
        stamp={loadStamp(view.calendarId) ?? ""}
        consent={consentWords(view.business, view.statusOnly)}
      />
    </>
  );
}
