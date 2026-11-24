"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { sendApplicationToSign } from "@/lib/actions/applications";
import { cancelClientMessages } from "@/lib/actions/client-messages";
import { DEMO_WORDS } from "@/lib/demo/words";

// The deal header's ⋮ panels that F1-6b adds (spec §17.1 item 1, C412): Send the application to sign (signing's own email, the press is
// the approval, F1-2d) and Cancel reminders (one approval's messages that still wait, client_message_cancel).

// F2-H (Should fix 3): on a demo client the panel shows the demo words, as every other send does, and no button (the action refuses too)
export function SendApplication({ opportunityId, state, again, demo = false }: { opportunityId: number; state: string; again: boolean; demo?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  async function send() {
    setBusy(true);
    setError(null);
    try {
      const done = await sendApplicationToSign({ opportunity_id: opportunityId });
      if (!done.ok) return setError(done.error);
      setStatus(done.data.emailed ? "Sent. The client has an email with the link to sign." : "Made, but the email has not gone yet. It is tried again within the hour.");
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">{state}</p>
      {demo ? (
        <p className="meta">{DEMO_WORDS.refused}</p>
      ) : (
        <p className="meta">The client gets an email from the business with a link to review the application and sign it. Pressing the button is your approval of that email.</p>
      )}
      <FormError id="send-application-error" message={error} />
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      {!demo && (
        <div>
          <Button type="button" disabled={busy} className="max-md:h-11 max-md:w-full" onClick={() => void send()}>
            {again ? "Sign again" : "Send the application to sign"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function CancelReminders({ waiting }: { waiting: { id: number; label: string; line: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  async function cancel(id: number, label: string) {
    setBusy(id);
    setError(null);
    try {
      const done = await cancelClientMessages({ id });
      if (!done.ok) return setError(done.error);
      setStatus(`Cancelled ${done.data.cancelled} ${done.data.cancelled === 1 ? "message" : "messages"}: ${label}.`);
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      <FormError id="cancel-reminders-error" message={error} />
      {waiting.length === 0 ? (
        <p className="meta">Nothing is waiting to go.</p>
      ) : (
        <ul aria-label="Messages waiting to go" className="flex flex-col">
          {waiting.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t py-2 text-sm first:border-t-0">
              <span className="min-w-0 break-words">
                <span className="font-medium">{w.label}</span>
                <span className="meta block">{w.line}</span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                aria-label={`Cancel reminders: ${w.label}`}
                className="max-md:h-11 max-md:w-full"
                onClick={() => void cancel(w.id, w.label)}
              >
                Cancel reminders
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
