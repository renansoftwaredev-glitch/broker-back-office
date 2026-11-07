"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { sendStatusUpdate } from "@/lib/actions/client-messages";

// "Send a status update" on a funding deal (engine Task 72, EN11): queues F's "An update on your file" for the deal's contact. The engine
// sends it by text, or by email when a text cannot go; when neither can, the sender gets the task to send it by hand.
// `label`: the button's words; "Send" in the funding deal page's header panel, whose button already says what it is (F1-6a).
export function StatusUpdateButton({ opportunityId, label = "Send a status update" }: { opportunityId: number; label?: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [result, setResult] = useState<string | null>(null);
  const hint = `status-update-hint-${opportunityId}`; // review m7: the hint is the button's description

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null);
    if (!(await submit(() => sendStatusUpdate({ opportunity_id: opportunityId })))) return;
    setResult("Queued to send. It shows in History once sent. If it cannot go, you get a task to send it yourself.");
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <p id={hint} className="meta">Sends &ldquo;An update on your file&rdquo; to the deal&rsquo;s contact: a text, or an email when a text cannot go.</p>
      <div>
        <Button type="submit" variant="secondary" disabled={busy} aria-describedby={hint}>{label}</Button>
      </div>
      <p role="status" className="text-sm">{result}</p>
      <FormError id="status-update-error" message={error} />
    </form>
  );
}
