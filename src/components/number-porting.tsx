"use client";

import { Check, Circle, Lock } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { setPortStep, startNumberPort } from "@/lib/actions/phone-numbers";
import { cancelLocked, PORT_STEPS, PORT_WORDS, type PortStep } from "@/lib/calls/porting";
import { spokenNumber } from "@/lib/calls/words";

// Task RXd-4 (spec rx-receptionist-spec.md §2 row F2, §17): Settings, Phone numbers, "Bring your own number". One checklist per number the
// business already has: each step with its words, a status in words and a shape (Done, To do, Locked), who marked it and when, and one short
// note. Every member reads it; owners and admins start a checklist, mark steps and write notes (the database checks the same). The cancel
// step has no button until test calls pass, and says why. Notes are stored masked, so the note shown is the one stored.
export type PortStepRow = { key: PortStep; done: boolean; by: string | null; on: string | null; note: string | null };
export type PortChecklist = { number: string; steps: PortStepRow[] };

const headingId = (number: string) => `port-${number.replace(/\D/g, "")}`;

export function NumberPorting({ clientId, admin, checklists }: { clientId: number; admin: boolean; checklists: PortChecklist[] }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const focusTo = useRef<string | null>(null);
  const errorId = useId();
  // a new checklist's heading takes focus once the page shows it (the refresh may land before or after the action's answer)
  const focusNew = () => {
    const heading = focusTo.current && document.getElementById(headingId(focusTo.current));
    if (heading) {
      heading.focus();
      focusTo.current = null;
    }
  };
  useEffect(focusNew, [checklists]);

  async function onStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const number = String(new FormData(event.currentTarget).get("port-number") ?? "");
    const started = await submit(() => startNumberPort({ clientId, number }));
    if (!started) return;
    formRef.current?.reset();
    setStatus(`Checklist ready for ${spokenNumber(started.number)}.`);
    focusTo.current = started.number;
    requestAnimationFrame(focusNew);
  }

  return (
    <section aria-labelledby="porting-title" className="card flex min-w-0 flex-col">
      <div className="flex flex-col gap-2 px-5 pt-4 pb-3 max-md:px-4">
        <h2 id="porting-title" className="section-title">
          {PORT_WORDS.title}
        </h2>
        <p className="meta max-w-prose">{PORT_WORDS.intro}</p>
        <p className="max-w-prose text-sm font-medium">{PORT_WORDS.never}</p>
        <p className="meta max-w-prose">{PORT_WORDS.uploads}</p>
      </div>
      {admin ? (
        <form ref={formRef} method="post" onSubmit={onStart} noValidate className="flex flex-wrap items-end gap-2 border-t px-5 py-4 max-md:px-4">
          <div className="w-full max-w-80">
            <TextField label={PORT_WORDS.numberLabel} id="port-number" type="tel" autoComplete="off" maxLength={30} hint={PORT_WORDS.numberHint} error={fieldErrors.number} />
          </div>
          <Button type="submit" disabled={busy} aria-describedby={error && !fieldErrors.number ? errorId : undefined}>
            {PORT_WORDS.start}
          </Button>
          <div className="w-full">
            <FormError id={errorId} message={error && !fieldErrors.number ? error : null} />
          </div>
        </form>
      ) : (
        <p className="border-t px-5 py-4 text-sm max-md:px-4">{PORT_WORDS.staff}</p>
      )}
      <p role="status" className="px-5 text-sm empty:hidden max-md:px-4">
        {status}
      </p>
      {checklists.map((c) => (
        <Checklist key={c.number} clientId={clientId} admin={admin} checklist={c} />
      ))}
    </section>
  );
}

function Checklist({ clientId, admin, checklist }: { clientId: number; admin: boolean; checklist: PortChecklist }) {
  const [status, setStatus] = useState("");
  const done = new Set(checklist.steps.filter((s) => s.done).map((s) => s.key));
  const id = headingId(checklist.number);
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col border-t px-5 py-4 max-md:px-4">
      <h3 id={id} tabIndex={-1} className="font-semibold tabular-nums">
        {spokenNumber(checklist.number)}
      </h3>
      <p className="meta">
        {done.size} of {PORT_STEPS.length} done
      </p>
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      <ol aria-label={`Steps for ${spokenNumber(checklist.number)}`} className="mt-2 flex flex-col">
        {checklist.steps.map((s) => (
          <StepItem
            key={s.key}
            clientId={clientId}
            number={checklist.number}
            admin={admin}
            step={s}
            locked={s.key === "cancel" && !s.done && cancelLocked(done)}
            onSaved={setStatus}
          />
        ))}
      </ol>
    </section>
  );
}

function StepItem({ clientId, number, admin, step, locked, onSaved }: {
  clientId: number;
  number: string;
  admin: boolean;
  step: PortStepRow;
  locked: boolean;
  onSaved: (words: string) => void;
}) {
  const words = PORT_STEPS.find((s) => s.key === step.key)!;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [editing, setEditing] = useState(false);
  const noteButton = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  const errorId = useId();
  const noteId = `note-${number.replace(/\D/g, "")}-${step.key}`;
  // the note field takes focus when it opens; its button gets it back once the form is gone
  useEffect(() => {
    if (editing) document.getElementById(noteId)?.focus();
    else if (back.current) {
      back.current = false;
      noteButton.current?.focus();
    }
  }, [editing, noteId]);

  function closeNote() {
    back.current = true;
    setEditing(false);
  }

  // not disabled while it saves: a disabled button loses focus, and the button stays where it is with its new words
  async function toggle() {
    if (busy) return;
    onSaved("");
    // no note: the stored one stays, whatever this page last loaded (fix round 1, M2)
    if (!(await submit(() => setPortStep({ clientId, number, step: step.key, done: !step.done })))) return;
    onSaved(`${step.done ? "Marked not done" : "Marked done"}: ${words.title}.`);
  }

  async function onNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSaved("");
    const note = String(new FormData(event.currentTarget).get(noteId) ?? "");
    // no done: the stored mark stays, whatever this page last loaded (fix round 2, R3)
    if (!(await submit(() => setPortStep({ clientId, number, step: step.key, note })))) return;
    onSaved(`Note saved: ${words.title}.`);
    closeNote();
  }

  return (
    <li className="flex min-w-0 flex-col gap-2 border-t py-3 first:border-t-0">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <p className="flex flex-wrap items-center gap-2">
            {step.done ? (
              <Chip tone="success">
                <Check aria-hidden="true" />
                Done
              </Chip>
            ) : locked ? (
              <Chip tone="warning">
                <Lock aria-hidden="true" />
                Locked
              </Chip>
            ) : (
              <Chip>
                <Circle aria-hidden="true" />
                To do
              </Chip>
            )}
            <span className="font-medium">{words.title}</span>
          </p>
          <p className="meta mt-1 max-w-prose">{words.detail}</p>
          {locked && <p className="mt-1 max-w-prose text-sm font-medium">{PORT_WORDS.locked}</p>}
          {step.done && (
            <p className="meta mt-1">
              Done by {step.by ?? PORT_WORDS.formerMember}
              {step.on ? ` on ${step.on}` : ""}.
            </p>
          )}
          {step.note && !editing && <p className="mt-1 max-w-prose text-sm [overflow-wrap:anywhere]">Note: {step.note}</p>}
        </div>
        {admin && !editing && (
          <div className="flex flex-wrap gap-1">
            {!locked && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`${step.done ? "Mark not done" : "Mark done"}: ${words.title}`}
                aria-disabled={busy || undefined}
                onClick={() => void toggle()}
              >
                {step.done ? "Mark not done" : "Mark done"}
              </Button>
            )}
            <Button ref={noteButton} type="button" variant="ghost" size="sm" aria-label={`${step.note ? "Edit note" : "Add note"}: ${words.title}`} onClick={() => setEditing(true)}>
              {step.note ? "Edit note" : "Add note"}
            </Button>
          </div>
        )}
      </div>
      {!editing && <FormError id={errorId} message={error} />}
      {editing && (
        <form
          ref={formRef}
          method="post"
          onSubmit={onNote}
          onKeyDown={(event) => event.key === "Escape" && closeNote()}
          noValidate
          aria-label={`Note on ${words.title}`}
          className="flex flex-wrap items-end gap-2"
        >
          <div className="w-full max-w-120">
            <TextField label="Note" id={noteId} maxLength={300} autoComplete="off" defaultValue={step.note ?? ""} hint={PORT_WORDS.noteHint} error={fieldErrors.note} />
          </div>
          <Button type="submit" disabled={busy} aria-describedby={error && !fieldErrors.note ? errorId : undefined}>
            Save note
          </Button>
          <Button type="button" variant="ghost" onClick={closeNote}>
            Cancel
          </Button>
          <div className="w-full">
            <FormError id={errorId} message={error && !fieldErrors.note ? error : null} />
          </div>
        </form>
      )}
    </li>
  );
}
