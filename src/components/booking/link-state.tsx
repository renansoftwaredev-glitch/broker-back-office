import { CalendarClock, CalendarX, Phone } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import { BOOKING_WORDS } from "@/lib/booking/words";
import { formatPhone } from "@/lib/contacts/phone";

// Task R5b-3: what a booking link that can do nothing reads. One page for every link that is unknown, used up, past its time or of a
// booking that is over (confirmation, one-time, reschedule and cancel links alike: no oracle), with the business's Call button when the
// link is one it made; and the page of a change the calendar no longer allows online (its own message, then Call).

export function LinkCard({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-12">
      <section className="card flex flex-col items-start gap-4 p-6 md:p-8">{children}</section>
    </main>
  );
}

// The business's name can be long: the button's words wrap inside the card on a phone, never past it (QA-1 C22).
export function CallButton({ business, phone }: { business: string; phone: string }) {
  return (
    <a href={`tel:${phone}`} className={cn(buttonVariants({ variant: "outline" }), "h-auto min-h-9 max-w-full justify-start py-2 text-left whitespace-normal")}>
      <Phone aria-hidden="true" className="size-4" />
      {`Call ${business}, ${formatPhone(phone)}`}
    </a>
  );
}

export function LinkExpired({ business, phone }: { business?: string | null; phone?: string | null }) {
  return (
    <LinkCard>
      <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
        <CalendarX aria-hidden="true" className="size-5" />
      </span>
      <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{BOOKING_WORDS.expired}</h1>
      <p className="text-[0.9375rem] leading-6 text-muted-foreground">{BOOKING_WORDS.expiredText}</p>
      {business && phone && <CallButton business={business} phone={phone} />}
    </LinkCard>
  );
}

export function ChangeClosed({ business, phone, message, when, children }: { business: string; phone: string | null; message: string | null; when: string; children?: ReactNode }) {
  return (
    <LinkCard>
      <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
        <CalendarClock aria-hidden="true" className="size-5" />
      </span>
      <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{BOOKING_WORDS.closed}</h1>
      <p className="text-[0.9375rem] leading-6">{when}</p>
      <p className="text-[0.9375rem] leading-6 text-muted-foreground [overflow-wrap:anywhere]">{message ?? BOOKING_WORDS.closedText}</p>
      {phone && <CallButton business={business} phone={phone} />}
      {children}
    </LinkCard>
  );
}
