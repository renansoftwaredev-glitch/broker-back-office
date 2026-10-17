"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { cancelScheduledMessage, editScheduledMessage } from "@/lib/actions/messages";
import { laterWords, quietWords } from "@/lib/conversations/compose";
import { cityOf, isoToWallClock } from "@/lib/time";

// A scheduled message's Edit and Cancel in the thread (Task R4a-2; GHL-PARITY E12). Edit opens its words, copies and time in place; the
// time is in the client's zone, and a text moved into the contact's quiet hours says so and offers the next allowed time. Edits stop a
// minute before it goes; Cancel works until it starts to go. Each change refreshes the thread (the actions call refresh); after a cancel the
// entry is gone, so focus goes to the composer's message box.
export type ScheduledRow = { id: number; channel: string; subject: string; body: string; cc: string[]; bcc: string[]; send_at: string };

export function ScheduledActions({ row, timeZone, who }: { row: ScheduledRow; timeZone: string; who: string }) {
  const router = useRouter();
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [editing, setEditing] = useState(false);
  const [quiet, setQuiet] = useState<string | null>(null);
  const [at, setAt] = useState(isoToWallClock(row.send_at, timeZone));
  const email = row.channel === "email";

  async function save(when: string) {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const done = await submit(() =>
      editScheduledMessage({
        id: row.id,
        subject: email ? String(data.get(`${id}-subject`) ?? "") : "",
        body: String(data.get(`${id}-body`) ?? ""),
        ...(email ? { cc: String(data.get(`${id}-cc`) ?? ""), bcc: String(data.get(`${id}-bcc`) ?? "") } : {}),
        at: when,
      }),
    );
    if (!done) return;
    if ("quietUntil" in done) return setQuiet(done.quietUntil);
    setEditing(false);
    router.refresh();
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(at);
  }
  async function cancel() {
    let cancelled = false;
    await submit(async () => {
      const result = await cancelScheduledMessage({ id: row.id });
      cancelled = result.ok;
      return result;
    });
    if (!cancelled) return;
    router.refresh();
    document.querySelector<HTMLTextAreaElement>("textarea[role='combobox']")?.focus();
  }

  if (!editing) {
    return (
      <div className="flex flex-col items-end gap-1">
        <div className="flex gap-1">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setEditing(true)} aria-label={`Edit the scheduled ${email ? "email" : "text"} to ${who}`}>
            Edit
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void cancel()} aria-label={`Cancel the scheduled ${email ? "email" : "text"} to ${who}`}>
            Cancel
          </Button>
        </div>
        <FormError id={`${id}-cancel-error`} message={error} />
      </div>
    );
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-label={`Edit the scheduled ${email ? "email" : "text"}`} className="flex w-full flex-col gap-2 rounded-md border bg-card p-3 text-left">
      <FormError id={`${id}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      {email && <TextField label="Subject" id={`${id}-subject`} defaultValue={row.subject} maxLength={200} error={fieldErrors.subject} />}
      {email && <TextField label="CC" id={`${id}-cc`} defaultValue={row.cc.join(", ")} error={fieldErrors.cc} />}
      {email && <TextField label="BCC" id={`${id}-bcc`} defaultValue={row.bcc.join(", ")} error={fieldErrors.bcc} />}
      <TextAreaField label="Message" id={`${id}-body`} defaultValue={row.body} maxLength={5000} error={fieldErrors.body} />
      <TextField
        label={`Date and time (${cityOf(timeZone)} time)`}
        id={`${id}-at`}
        type="datetime-local"
        value={at}
        onChange={(e) => {
          setAt(e.target.value);
          setQuiet(null);
        }}
        error={fieldErrors.at}
      />
      {quiet && (
        <div className="flex flex-col gap-2 text-sm" role="status">
          <p>{quietWords(quiet, new Date(), timeZone)}</p>
          <Button type="button" variant="outline" size="sm" className="w-fit" disabled={busy} onClick={() => void save(isoToWallClock(quiet, timeZone))}>
            Use {laterWords(quiet, new Date(), timeZone)}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
          Close
        </Button>
      </div>
    </form>
  );
}
