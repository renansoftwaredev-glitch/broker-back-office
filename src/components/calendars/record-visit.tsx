"use client";

import { History } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { recordVisit } from "@/lib/actions/appointments";
import { BOARD_WORDS, zoneName } from "@/lib/calendars/board";
import { isoToWallClock, wallClockToIso } from "@/lib/time";
import { Modal, openModal } from "./shared";

// Record a past visit (Task R5a-3 fix round 1, Ruling EN386 (1)): on the contact and deal pages, beside Book appointment, for a visit that
// already happened (the old free-time form could record one). What it was, when (in the client's zone, before now), how long, notes. It
// is saved completed and the recorder's, with no slot check and no reminders; the timeline and the audit log say so.
const LENGTHS: [minutes: number, words: string][] = [[15, "15 minutes"], [30, "30 minutes"], [45, "45 minutes"], [60, "1 hour"], [90, "1 hour 30 minutes"], [120, "2 hours"]];

export function RecordVisitButton({ clientId, contactId, dealId, timeZone }: { clientId: number; contactId: number; dealId: number | null; timeZone: string }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState("");
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Button type="button" variant="outline" size="sm" onClick={() => (setDone(""), setOpen(true))}>
        <History aria-hidden="true" />
        {BOARD_WORDS.record}
      </Button>
      <p role="status" className="text-sm empty:sr-only">
        {done}
      </p>
      {open && <RecordVisitDialog clientId={clientId} contactId={contactId} dealId={dealId} timeZone={timeZone} onClose={() => setOpen(false)} onDone={setDone} />}
    </div>
  );
}

function RecordVisitDialog({ clientId, contactId, dealId, timeZone, onClose, onDone }: {
  clientId: number; contactId: number; dealId: number | null; timeZone: string; onClose: () => void; onDone: (words: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const zone = zoneName(timeZone, "longGeneric");
  const now = isoToWallClock(new Date().toISOString(), timeZone);
  useEffect(() => openModal(dialog), []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (field: string) => String(data.get(field) ?? "");
    const startsAt = wallClockToIso(text("record-when"), timeZone);
    const title = text("record-title").trim();
    const saved = await submit(async () => {
      if (!startsAt) return { ok: false, error: "Check the highlighted fields.", fieldErrors: { startsAt: "Enter a valid date and time" } };
      return recordVisit({ clientId, contactId, dealId, title, startsAt, minutes: Number(text("record-length")), notes: text("record-notes") });
    });
    if (saved === null) return;
    dialog.current?.close();
    onDone(`Recorded: ${title}.`);
  }

  return (
    <Modal dialog={dialog} title="Record a past visit" sub="A visit that already happened. It is saved as completed and starts no reminders." onClose={onClose}>
      <form ref={formRef} method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-3 px-5 pb-5 max-md:px-4">
        <TextField label="What it was" id="record-title" defaultValue="Visit" autoComplete="off" maxLength={200} error={fieldErrors.title} />
        <TextField label={`When (${zone})`} id="record-when" type="datetime-local" max={now} error={fieldErrors.startsAt} />
        <SelectField label="Length" id="record-length" defaultValue="60" error={fieldErrors.minutes}>
          {LENGTHS.map(([minutes, words]) => (
            <option key={minutes} value={minutes}>
              {words}
            </option>
          ))}
        </SelectField>
        <TextAreaField label="Notes (optional)" id="record-notes" rows={2} maxLength={2000} hint={BOARD_WORDS.notesHint} error={fieldErrors.notes} />
        <FormError id="record-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Record visit
          </Button>
        </div>
      </form>
    </Modal>
  );
}
