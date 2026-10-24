import { CalendarCheck, CalendarX, Phone } from "lucide-react";
import type { Metadata } from "next";
import { buttonVariants } from "@/components/ui/button";
import { confirmBooking } from "@/lib/booking/actions";
import { confirmView } from "@/lib/booking/server";
import { spanTimes, zoneTitle } from "@/lib/booking/words";
import { dayLong } from "@/lib/calendars/board";
import { formatPhone } from "@/lib/contacts/phone";
import { localDate } from "@/lib/time";

export const metadata: Metadata = { title: { absolute: "Confirm your booking" }, robots: { index: false, follow: false } };

// /b/confirm/<token> (Task R5b-2, "Confirm new bookers"): the link a booker with no other history gets by email or text. Opening it
// changes nothing (a link scanner GETs it); its one button posts. An unknown, expired or used-up link of a cancelled booking reads "This
// link has expired", with the business's Call button when the link is one it made.
export default async function ConfirmPage({ params }: PageProps<"/b/confirm/[token]">) {
  const { token } = await params;
  const v = await confirmView(token);
  const when = v && (
    <p className="text-[0.9375rem] leading-6">
      {`${v.title}, ${dayLong(localDate(new Date(v.startsAt), v.timeZone))}, ${spanTimes(v.startsAt, v.endsAt, v.timeZone)} (${zoneTitle(v.timeZone)}), with ${v.business}.`}
    </p>
  );
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-12">
      <section className="card flex flex-col items-start gap-4 p-6 md:p-8">
        {!v || v.state === "expired" ? (
          <>
            <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
              <CalendarX aria-hidden="true" className="size-5" />
            </span>
            <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">This link has expired</h1>
            <p className="text-[0.9375rem] leading-6 text-muted-foreground">To change or confirm a booking, contact the business.</p>
            {v?.phone && (
              <a href={`tel:${v.phone}`} className={buttonVariants({ variant: "outline" })}>
                <Phone aria-hidden="true" className="size-4" />
                {`Call ${v.business}, ${formatPhone(v.phone)}`}
              </a>
            )}
          </>
        ) : v.state === "done" ? (
          <>
            <span className="flex size-11 items-center justify-center rounded-full bg-success-soft text-success">
              <CalendarCheck aria-hidden="true" className="size-5" />
            </span>
            <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">Your booking is confirmed</h1>
            {when}
          </>
        ) : (
          <>
            <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">Confirm your booking</h1>
            {when}
            <form method="post" action={confirmBooking.bind(null, token)} className="w-full">
              <button type="submit" className={`${buttonVariants({ size: "lg" })} min-h-11 w-full text-base`}>
                Confirm my booking
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
