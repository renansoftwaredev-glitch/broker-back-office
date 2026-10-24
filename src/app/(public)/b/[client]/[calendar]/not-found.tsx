import { CalendarX } from "lucide-react";
import { BOOKING_WORDS } from "@/lib/booking/words";

// Every booking link that books nothing reads the same (an unknown business or calendar, one turned off, one of a type that is not
// bookable yet, a business in Deleted), so the page tells nobody which it was.
export default function BookingNotFound() {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-12">
      <section className="card flex flex-col items-start gap-3 p-6 md:p-8">
        <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
          <CalendarX aria-hidden="true" className="size-5" />
        </span>
        <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{BOOKING_WORDS.unavailable}</h1>
        <p className="text-[0.9375rem] leading-6 text-muted-foreground">{BOOKING_WORDS.unavailableText}</p>
      </section>
    </main>
  );
}
