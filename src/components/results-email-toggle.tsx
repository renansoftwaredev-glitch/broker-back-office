"use client";

import { MailCheck, MailX } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { setResultsEmail } from "@/lib/actions/results";

// An owner's own switch for the monthly results email on this client (engine Task 91): one button that says what it does, a status line
// that says what is so now (a live region, so the change is announced), and the error in words.
export function ResultsEmailToggle({ clientId, on, when, lastSent }: { clientId: number; on: boolean; when: string; lastSent: string | null }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [done, setDone] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = await submit(() => setResultsEmail(clientId, !on));
    if (!data) return;
    setDone(data.on ? "You will get this email each month again." : "You will not get this email any more.");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="max-w-[62ch] text-sm">
          {on ? `You get these numbers by email ${when}.` : "You do not get these numbers by email."}
          {on && lastSent && ` Last sent to you ${lastSent}.`}
        </p>
        <form ref={formRef} method="post" onSubmit={onSubmit} aria-label="Monthly email">
          <Button type="submit" variant="outline" disabled={busy} aria-describedby={error ? "results-email-error" : undefined}>
            {on ? <MailX aria-hidden="true" /> : <MailCheck aria-hidden="true" />}
            {on ? "Stop emailing me this" : "Email me this each month"}
          </Button>
        </form>
      </div>
      <FormError id="results-email-error" message={error} />
      <p role="status" className="meta empty:sr-only">{done}</p>
    </div>
  );
}
