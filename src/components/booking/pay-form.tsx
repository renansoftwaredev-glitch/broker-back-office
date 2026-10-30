"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { payDeposit } from "@/lib/booking/actions";
import { PAY_WORDS } from "@/lib/booking/words";

// Task R5d-1: the pay page's one button (a form post, without scripts too): the provider's own page takes the card, never this app.
export function PayForm({ token, label }: { token: string; label: string }) {
  const [state, action, pending] = useActionState<{ error: string | null }, FormData>(payDeposit.bind(null, token), { error: null });
  return (
    <form action={action} className="flex w-full flex-col gap-3">
      {state.error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2.5 text-sm text-destructive">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className={`${buttonVariants({ size: "lg" })} min-h-11 w-full text-base`}>
        {pending ? PAY_WORDS.paying : label}
      </button>
    </form>
  );
}

const EVERY_MS = 5_000; // [A]
const UP_TO_MS = 120_000; // [A] then the booker reloads it themselves

// Back from the provider's page before its word reached us: the page reads the booking again every 5 seconds for 2 minutes (it changes to
// "You're booked" once the payment is in), said in a polite live region; `late` is what it says after that.
export function PayConfirming({ late = PAY_WORDS.stillConfirming }: { late?: string }) {
  const router = useRouter();
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const began = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - began > UP_TO_MS) {
        clearInterval(timer);
        setWaited(true);
      } else router.refresh();
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [router]);
  return (
    <p role="status" className="rounded-lg border bg-secondary px-3 py-2.5 text-sm">
      {waited ? late : PAY_WORDS.confirming}
    </p>
  );
}
