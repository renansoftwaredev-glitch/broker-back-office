"use client";

import { type FormEvent, useId, useRef, useState } from "react";
import { useActionStatus } from "@/components/action-status";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { ConfirmDialog } from "@/components/workflow-list";
import { recordSignoff, releaseToClient, type Signoff } from "@/lib/actions/grant-release";

// The Release page's controls (grant writer Phase 4 Task 24, spec §16, §17 steps 17 to 19): record a grant professional's review of the
// listed points, an owner's or admin's waiver acknowledging each one, or the "Check by hand" items ticked (recordSignoff; each counts on the
// text and budget as they are now); copy "What to check before you approve" for an email to the client (nothing is sent from here); and
// "Release to the client" with what was checked (releaseToClient builds, checks and stores the client package, then moves the application
// to client review). `primary`: the form of the guide's current step, drawn as the page's one primary action. Every refusal comes back in
// its own words.

// by: the counting sign-off that covers it already, in words (shown in place of its checkbox), when the form is also the page's list
type Item = { key: string; words: string; by?: { words: string; tone: ChipTone } | null };
// fix round 1 (M7): the note's label says what each kind records; its hint the length
// fix wave FW-c: an owner or admin records a grant professional's review, saying that the person named here reviewed each point ticked
const KIND_WORDS: Record<Signoff["kind"], { legend: string; tick: string; name: string; role: string; note: string; hint: string; submit: string; attest?: string }> = {
  professional_reviewed: {
    legend: "Points the grant professional reviewed", tick: "", name: "Their name", role: "Their role or credential",
    note: "What they checked", hint: "In 10 to 1,000 characters.", submit: "Record the review",
    attest: "You record that the grant professional named below reviewed each point you tick. Your name is kept with the record.",
  },
  professional_waived: {
    legend: "Tick each point to acknowledge it is not reviewed", tick: "I acknowledge: ", name: "Your name", role: "Your role",
    note: "Why the review is waived", hint: "In 10 to 1,000 characters.", submit: "Waive the review",
  },
  hand_checks_done: {
    legend: "Items you checked by hand", tick: "", name: "Your name", role: "Your role",
    note: "What you checked", hint: "What you checked and where, in 10 to 1,000 characters.", submit: "Record the checks",
  },
};

/** A sign-off of the current text: the points or items it covers (a waiver must tick every one), who, and what was checked. */
export function SignoffForm({ clientId, applicationId, kind, items, primary }: {
  clientId: number; applicationId: number; kind: Signoff["kind"]; items: Item[]; primary: boolean;
}) {
  const id = useId();
  const words = KIND_WORDS[kind];
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [said, setSaid] = useState("");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    setSaid("");
    const done = await submit(() => recordSignoff(clientId, applicationId, {
      kind, covers: form.getAll("covers").map(String), personName: text("person_name"), personRole: text("person_role"), note: text("note"),
    }));
    if (done) setSaid("Recorded.");
  }
  return (
    <form ref={formRef} aria-label={words.submit} onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} className="flex min-w-0 max-w-2xl flex-col gap-3">
      {words.attest && <p className="max-w-[70ch] text-sm">{words.attest}</p>}
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={fieldErrors.covers ? `${id}-covers-error` : undefined}>
        <legend className="mb-1 text-sm font-medium">{words.legend}</legend>
        {items.map((item) => (item.by ? (
          <p key={item.key} className="flex min-w-0 flex-col items-start gap-1 pl-[1.625rem] text-sm sm:flex-row sm:justify-between sm:gap-4">
            <span className="min-w-0 max-w-[65ch] text-muted-foreground [overflow-wrap:anywhere]">{item.words}</span>
            <Chip tone={item.by.tone}>{item.by.words}</Chip>
          </p>
        ) : (
          <label key={item.key} className="flex min-w-0 cursor-pointer items-start gap-2.5 text-sm">
            <input type="checkbox" name="covers" value={item.key} required={kind === "professional_waived"} className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 max-w-[65ch] [overflow-wrap:anywhere]">{words.tick}{item.words}</span>
          </label>
        )))}
        <FormError id={`${id}-covers-error`} message={fieldErrors.covers ?? null} live={false} />
      </fieldset>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <TextField label={words.name} id={`${id}-person_name`} name="person_name" required maxLength={200} autoComplete="name" error={fieldErrors.person_name ?? null} />
        <TextField label={words.role} id={`${id}-person_role`} name="person_role" required maxLength={200} error={fieldErrors.person_role ?? null} />
      </div>
      <TextAreaField label={words.note} id={`${id}-note`} name="note" required minLength={10} maxLength={1000} hint={words.hint} error={fieldErrors.note ?? null} />
      <FormError id={`${id}-error`} message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant={primary ? "default" : "outline"} focusableWhenDisabled disabled={busy}>{busy ? "Recording…" : words.submit}</Button>
        <p role="status" className="text-sm empty:sr-only">{said}</p>
      </div>
    </form>
  );
}

/** "Copy the list": the list as plain text, for an email to the client. Nothing is sent from here. */
export function CopyList({ text }: { text: string }) {
  const [said, setSaid] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied. Paste it into your email to the client.");
    } catch {
      setSaid("Could not copy. Select the list above and copy it.");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => void copy()}>Copy the list</Button>
      <p role="status" className="text-sm empty:sr-only">{said}</p>
    </div>
  );
}

/** "Release to the client", with what was checked (10 to 500 characters), after a question that says what the release does. */
export function ReleaseForm({ clientId, applicationId, primary }: { clientId: number; applicationId: number; primary: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const note = useRef("");
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const say = useActionStatus(); // bridge B4: the form leaves the page once it released; what became of the package is said in the page's status line
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    note.current = String(new FormData(event.currentTarget).get("note") ?? "");
    dialog.current?.showModal();
  }
  async function confirm() {
    const done = await submit(() => releaseToClient(clientId, applicationId, note.current));
    dialog.current?.close(); // a refusal shows under the form, by its field when it is the note's
    if (done) {
      formRef.current?.reset();
      say?.(`Released to the client. ${done.words}`);
    }
  }
  return (
    <form ref={formRef} aria-label="Release to the client" onSubmit={onSubmit} onKeyDown={stopEnterSubmit} className="flex min-w-0 max-w-2xl flex-col gap-3">
      <TextAreaField label="What was checked before the release" id="release-note" name="note" required minLength={10} maxLength={500}
        hint="10 to 500 characters. It is kept with the release, beside your name." error={fieldErrors.note ?? null} />
      <FormError id="release-error" message={error} />
      <div>
        <Button type="submit" variant={primary ? "default" : "outline"} focusableWhenDisabled disabled={busy}>{busy ? "Releasing…" : "Release to the client"}</Button>
      </div>
      <ConfirmDialog dialogRef={dialog} title="Release to the client?" confirmLabel="Yes, release it" busy={busy} error={null} onConfirm={() => void confirm()}>
        <p className="text-sm">
          The client package is made from the current text and budget, checked again, and kept with the client&apos;s documents. The application moves
          to client review, and your team is told. The package becomes the version the client approves, approved inside the agency by you. Nothing is
          sent to the client from here.
        </p>
      </ConfirmDialog>
    </form>
  );
}
