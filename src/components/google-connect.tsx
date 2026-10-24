"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { type FormEvent, useId, useState, useTransition } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { chooseAlertClient, startGoogleConnect } from "@/lib/actions/connections";
import { GOOGLE_CONNECT_SCOPES } from "@/lib/connectors/google/spec";

// "Connect Google" on the Google card (engine Task 20), for owners and admins: the first of two clicks. The action sends the browser to
// Google's own page (the second click is Google's Allow) and answers only when it refuses, in words shown here. Its redirect is Next's
// to finish, so it is rethrown inside the transition rather than read as a failure. `label`: the button's own words (Task R5b-1's
// "Reconnect Google" on Settings → Calendars).
export function GoogleConnect({ clientId, again, label }: { clientId: number; again: boolean; label?: string }) {
  const errorId = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const refused = await startGoogleConnect({ client_id: clientId, scopes: GOOGLE_CONNECT_SCOPES });
        if (!refused.ok) setError(refused.error);
      } catch (thrown) {
        unstable_rethrow(thrown); // the redirect to Google's page
        setError("Could not reach the server. Check your connection and try again.");
      }
    });
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <div>
        <Button type="submit" disabled={pending} aria-describedby={error ? errorId : undefined}>
          {pending ? "Opening Google…" : (label ?? (again ? "Connect Google again" : "Connect Google"))}
        </Button>
      </div>
      <FormError id={errorId} message={error} />
    </form>
  );
}

// "Use this client's email for agency alerts and the monthly results" (Task 21; Task 91 review I-4), for the agency's owner: the daily
// "Workflow failing" emails to the owners and admins, and every client's monthly results to the owners, go out through this client's own
// email sender. A refusal shows in words; done, the page shows the choice.
export function AlertClientForm({ clientId }: { clientId: number }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    if (!(await submit(() => chooseAlertClient({ client_id: clientId })))) return;
    setStatus("Agency alerts and the monthly results now go out from this client's email.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <div>
        <Button type="submit" variant="outline" disabled={busy} className="h-auto max-w-full py-2 text-left whitespace-normal">Use this client&apos;s email for agency alerts and the monthly results</Button>
      </div>
      <FormError id="alert-client-error" message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}
