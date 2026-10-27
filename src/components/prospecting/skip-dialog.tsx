"use client";

import { type RefObject, useState } from "react";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { decideLead } from "@/lib/actions/outreach";
import { SKIP_WORDS } from "@/lib/outreach/lead-words";
import { SKIP_REASONS, type SkipReason } from "@/lib/outreach/types";

// Skip asks one reason (Screen decision 13): the six reasons, a note for Other. The business enters the 12-month seen ledger, so it does not
// come back tomorrow. A modal <dialog>: focus starts on the first reason, Escape closes it and focus goes back to the Skip that opened it.
const OFFLINE = "Could not reach the server. Check your connection and try again.";

export function SkipDialog({ dialog, clientId, lead, onSkipped }: {
  dialog: RefObject<HTMLDialogElement | null>; clientId: number; lead: { id: number; name: string } | null; onSkipped: (name: string) => void;
}) {
  const [reason, setReason] = useState<SkipReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function skip(event: React.FormEvent) {
    event.preventDefault();
    if (!lead) return;
    if (!reason) return setError("Choose why.");
    if (reason === "other" && !note.trim()) return setError("Say why.");
    setBusy(true);
    setError(null);
    try {
      const result = await decideLead({ clientId, leadId: lead.id, decision: "skip", reason, note: reason === "other" ? note : null });
      if (!result.ok) setError(result.error);
      else {
        dialog.current?.close();
        setReason(null);
        setNote("");
        onSkipped(lead.name);
      }
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  return (
    <dialog ref={dialog} aria-labelledby="skip-title" onClose={() => setError(null)}
      className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]">
      <form onSubmit={skip} className="flex flex-col gap-4">
        <h2 id="skip-title" className="section-title">Skip {lead?.name}?</h2>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm">Why? It is not found again for 12 months.</legend>
          {SKIP_REASONS.map((r) => (
            <label key={r} className="flex items-center gap-2 text-sm">
              <input type="radio" name="skip-reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
              {SKIP_WORDS[r]}
            </label>
          ))}
        </fieldset>
        {reason === "other" && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="skip-note" className="text-sm font-medium">Say why</label>
            <textarea id="skip-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={`min-h-20 py-2 ${control}`} />
          </div>
        )}
        <FormError id="skip-error" message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="submit" disabled={busy}>Skip</Button>
        </div>
      </form>
    </dialog>
  );
}
