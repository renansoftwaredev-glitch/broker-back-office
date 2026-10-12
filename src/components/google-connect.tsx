"use client";

import { unstable_rethrow } from "next/navigation";
import { type FormEvent, useId, useState, useTransition } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { startGoogleConnect } from "@/lib/actions/connections";
import { GOOGLE_CONNECT_SCOPES } from "@/lib/connectors/google/spec";

// "Connect Google" on the Google card (engine Task 20), for owners and admins: the first of two clicks. The action sends the browser to
// Google's own page (the second click is Google's Allow) and answers only when it refuses, in words shown here. Its redirect is Next's
// to finish, so it is rethrown inside the transition rather than read as a failure.
export function GoogleConnect({ clientId, again }: { clientId: number; again: boolean }) {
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
          {pending ? "Opening Google…" : again ? "Connect Google again" : "Connect Google"}
        </Button>
      </div>
      <FormError id={errorId} message={error} />
    </form>
  );
}
