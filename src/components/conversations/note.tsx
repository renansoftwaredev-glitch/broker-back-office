"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormError, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { deleteConversationNote, editConversationNote } from "@/lib/actions/conversations";
import type { ActionResult } from "@/lib/actions/result";
import { NOTE_WORDS } from "@/lib/conversations/notes";

// An internal note's Edit and Delete in the thread (Task R4a-3): its author's only, for 15 minutes after it was written (the page shows them
// only then; the database refuses after that with words). Edit opens the words in place; someone newly @mentioned gets an alert. Delete asks
// once more, then leaves "Note deleted" in its place, and focus goes to that line (fix round 1, N-3: the buttons it was on are gone). Each
// change refreshes the thread (the actions call refresh).
let focusDeleted: number | null = null; // the note just deleted here, whose "Note deleted" line takes focus when it arrives

/** "Note deleted" in a deleted note's place; it takes focus when it replaces the note this person just deleted. */
export function DeletedNote({ id }: { id: number }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focusDeleted !== id) return;
    focusDeleted = null;
    line.current?.focus();
  }, [id]);
  return (
    <p ref={line} tabIndex={-1} className="text-sm text-muted-foreground italic">
      {NOTE_WORDS.deleted}
    </p>
  );
}

export function NoteActions({ id, body }: { id: number; body: string }) {
  const router = useRouter();
  const formId = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) yes.current?.focus();
  }, [confirming]);

  // both actions answer `null` on success, which `submit` also returns on a failure: the result's own `ok` says which it was
  async function run(action: () => Promise<ActionResult<null>>): Promise<boolean> {
    let done = false;
    await submit(async () => {
      const result = await action();
      done = result.ok;
      return result;
    });
    return done;
  }
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get(`${formId}-body`) ?? "");
    if (await run(() => editConversationNote({ id, body: text }))) {
      setEditing(false);
      router.refresh();
    }
  }
  async function remove() {
    focusDeleted = id;
    if (await run(() => deleteConversationNote({ id }))) router.refresh();
    else focusDeleted = null;
  }

  if (editing) {
    return (
      <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-label="Edit the note" className="flex flex-col gap-2">
        <FormError id={`${formId}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <TextAreaField label="Note" id={`${formId}-body`} defaultValue={body} maxLength={5000} error={fieldErrors.body} />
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
  return (
    <div className="flex flex-wrap items-center gap-1">
      {confirming ? (
        <>
          <span className="text-sm">Delete this note?</span>
          <Button ref={yes} type="button" variant="destructive" size="sm" disabled={busy} onClick={() => void remove()}>
            Delete note
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
            Keep it
          </Button>
        </>
      ) : (
        <>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setEditing(true)} aria-label="Edit the note">
            Edit
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(true)} aria-label="Delete the note">
            Delete
          </Button>
        </>
      )}
      <FormError id={`${formId}-action-error`} message={error} />
    </div>
  );
}
