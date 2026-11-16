"use client";

import { CalendarClock, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Modal, openModal } from "@/components/calendars/shared";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { approveClientMessage } from "@/lib/actions/client-messages";
import { createTask } from "@/lib/actions/tasks";
import { dayWords } from "@/lib/format";
import { FOOTER_MISSING } from "@/lib/funding/footer";
import { GROWTH_WORDS } from "@/lib/funding/gaps";
import { renderTemplate } from "@/lib/funding/templates";
import { wallClockToIso } from "@/lib/time";

// The growth card's two actions (funding F-2 spec §11.2, F2-G): Recheck on {day}, a task for the deal's owner due that day at 9:00 in the
// client's zone, and Email these steps to {first}, the Send dialog with growth_steps: the steps as the card words them (staff may edit
// them), the day said in words, the exact email (body, unsubscribe line, footer) and Send as the person's approval. The action runs the
// send's own checks on the steps first (C568), so a refused line says why in the dialog, before anything is queued. Fix round 1 (EN887):
// the email goes only to a contact with an address (I4: funding is never offered by text); it says when we check again, so a sent email adds
// the same recheck task, once a day (I5); Recheck is spent once it added the day's task (M3).
export function GrowthActions({ ids, business, today, initialDay, timeZone, steps, to, footer, owner, recheckDays, demoWords }: {
  ids: { client: number; contact: number | null; opportunity: number };
  business: string;
  today: string;
  initialDay: string; // the recheck default: the earliest target day, else 90 days out
  timeZone: string;
  steps: string[]; // the card's lines; none: nothing to email
  to: { first: string; name: string; email: string | null } | null; // the deal's contact
  footer: string | null;
  owner: string; // whom the recheck task is for: the deal's owner, else the person pressing (M2)
  recheckDays: string[]; // the days of the deal's open recheck tasks when the page loaded (EN888 3)
  demoWords: string | null; // a typed demo client: the reason in place of the email (DS-9)
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [day, setDay] = useState(initialDay);
  const [text, setText] = useState(steps.join("\n"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null); // the card's
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [stepsError, setStepsError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [rechecked, setRechecked] = useState(recheckDays); // the days that have their recheck task, this visit's included
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today;
  const who = to?.first || "the client";
  const mail = to?.email ? { ...to, email: to.email } : null;
  const title = GROWTH_WORDS.task(business);
  // the email as it goes, filled here only to show it ("[the steps]" while the box is empty: the action asks for them)
  const email = renderTemplate("growth_steps", { first_name: to?.first || "there", steps: text.trim() || "[the steps]", when: valid ? dayWords(day) : "[the day]" });

  // one action at a time; its refusal shows where it was pressed
  async function run(what: () => Promise<string | null>, show: (message: string | null) => void) {
    setBusy(true);
    show(null);
    try {
      show(await what());
    } catch {
      show("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // the day's recheck task: null once added, else why it was not
  async function addTask(): Promise<string | null> {
    const done = await createTask({ client_id: ids.client, title, contact_id: ids.contact, opportunity_id: ids.opportunity, due_at: wallClockToIso(`${day}T09:00`, timeZone), assignee_user_id: owner });
    if (!done.ok) return done.error;
    setRechecked((days) => [...days, day]);
    return null;
  }

  const recheck = () =>
    run(async () => {
      if (!valid) return "Use today or a later date.";
      const failed = await addTask();
      if (failed) return failed;
      setStatus(`Added the task "${title}", due ${dayWords(day)}. It is under More, in Tasks.`);
      router.refresh();
      return null;
    }, setError);

  const send = () =>
    run(async () => {
      setStepsError(null);
      if (!valid) return "Use today or a later date for when you will check again.";
      const done = await approveClientMessage({ opportunity_id: ids.opportunity, template: "growth_steps", item_keys: [], reminders: false, values: { steps: text, when: day } });
      if (!done.ok) {
        // a refused line, or the box left empty, shows under the steps; anything else under the buttons
        const field = done.fieldErrors?.["values.steps"];
        if (field) setStepsError(field);
        return field ? null : (done.fieldErrors?.["values.when"] ?? done.error);
      }
      dialog.current?.close();
      // I5: the email says we check again on this day, so the same task goes with it, unless Recheck already added it
      if (rechecked.includes(day)) setStatus(`Sent the steps to ${who}. The task "${title}", due ${dayWords(day)}, is already added.`);
      else {
        const failed = await addTask();
        setStatus(
          failed === null
            ? `Sent the steps to ${who} and added the task "${title}", due ${dayWords(day)}.`
            : `Sent the steps to ${who}, but the task did not save: ${failed} Press ${GROWTH_WORDS.recheck(day)} to add it.`,
        );
      }
      router.refresh();
      return null;
    }, setDialogError);

  return (
    <div className="mt-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3 max-md:flex-col max-md:items-stretch">
        <TextField type="date" label="Check again on" id="growth-day" value={day} min={today} required onChange={(e) => setDay(e.target.value)} />
        {steps.length > 0 && mail && !demoWords && (
          <Button
            type="button"
            disabled={busy}
            className="max-md:h-11"
            onClick={() => {
              setDialogError(null);
              setStepsError(null);
              openModal(dialog);
            }}
          >
            <Send aria-hidden="true" />
            {GROWTH_WORDS.email(who)}
          </Button>
        )}
        <Button type="button" variant="outline" disabled={busy || rechecked.includes(day)} className="max-md:h-11" onClick={() => void recheck()}>
          <CalendarClock aria-hidden="true" />
          {valid ? GROWTH_WORDS.recheck(day) : "Recheck on this day"}
        </Button>
      </div>
      {steps.length > 0 && (demoWords || !mail) && (
        <p className="meta">{demoWords ?? (to ? GROWTH_WORDS.noEmail(who) : "Add a contact to this deal to email these steps.")}</p>
      )}
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      <FormError id="growth-error" message={error} />
      <Modal dialog={dialog} title={GROWTH_WORDS.email(who)} busy={busy} wide>
        {mail && (
          <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">To</dt>
              <dd className="break-words">{`${mail.name} · ${mail.email}`}</dd>
              <dt className="text-muted-foreground">When</dt>
              <dd>Now, within the minute</dd>
              <dt className="text-muted-foreground">Subject</dt>
              <dd className="break-words">{email.subject}</dd>
            </dl>
            <TextAreaField
              label="The steps, one a line"
              id="growth-steps"
              rows={5}
              maxLength={800}
              value={text}
              error={stepsError}
              hint="Edit them if you like. The email says them as written."
              onChange={(e) => setText(e.target.value)}
            />
            <div className="rounded-md border bg-surface-2 px-4 py-3 text-sm whitespace-pre-line break-words">
              {`${email.body}\n\nUnsubscribe: [unsubscribe link]${footer ? `\n\n${footer}` : ""}`}
            </div>
            {!footer && <p className="meta">{FOOTER_MISSING}</p>}
            <p className="meta">
              {`This goes only if ${who} agreed to emails about other funding. Pressing Send is your approval of this email. It is recorded with your name and the time.`}
            </p>
            <FormError id="growth-dialog-error" message={dialogError} />
            <div className="flex justify-end gap-2 max-md:flex-col-reverse">
              <Button type="button" variant="outline" disabled={busy} className="max-md:h-11" onClick={() => dialog.current?.close()}>
                Cancel
              </Button>
              <Button type="button" disabled={busy} className="max-md:h-11" onClick={() => void send()}>
                <Send aria-hidden="true" />
                Send
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
