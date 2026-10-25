"use client";

import { CalendarX, CircleCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cancelBooking, type CancelResult } from "@/lib/booking/actions";
import { BOOKING_WORDS } from "@/lib/booking/words";

// Task R5b-3: the cancel link's one button (a form post; without scripts too) and what it answers: cancelled, or (closed or over since the
// page was opened) the page again, which says why.
export function CancelForm({ token, when, business, reschedule }: { token: string; when: string; business: string; reschedule: string | null }) {
  const router = useRouter();
  const [state, action, pending] = useActionState<CancelResult, FormData>(cancelBooking.bind(null, token), { done: false, gone: false, error: null });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (state.gone) router.refresh();
    if (state.done) heading.current?.focus();
  }, [state, router]);
  if (state.done)
    return (
      <>
        <span className="flex size-11 items-center justify-center rounded-full bg-success-soft text-success">
          <CircleCheck aria-hidden="true" className="size-5" />
        </span>
        <h1 ref={heading} tabIndex={-1} className="page-title text-balance outline-none max-md:text-2xl max-md:leading-8">{BOOKING_WORDS.cancelled}</h1>
        <p role="status" className="text-[0.9375rem] leading-6">{`${when} ${BOOKING_WORDS.cancelledHas(business)}`}</p>
      </>
    );
  return (
    <>
      <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
        <CalendarX aria-hidden="true" className="size-5" />
      </span>
      <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{BOOKING_WORDS.cancelTitle}</h1>
      <p className="text-[0.9375rem] leading-6">{when}</p>
      <form method="post" action={action} className="flex w-full flex-col gap-3">
        {state.error && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2.5 text-sm text-destructive">
            {state.error}
          </p>
        )}
        <button type="submit" disabled={pending} className={`${buttonVariants({ size: "lg", variant: "destructive" })} min-h-11 w-full text-base`}>
          {pending ? BOOKING_WORDS.cancelling : BOOKING_WORDS.cancelButton}
        </button>
      </form>
      {reschedule && (
        <a href={reschedule} className="self-center rounded px-0.5 text-sm font-medium underline underline-offset-4">
          {BOOKING_WORDS.pickInstead}
        </a>
      )}
    </>
  );
}
