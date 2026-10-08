"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { addNote } from "@/lib/actions/activities";
import { recordConsent } from "@/lib/actions/consents";
import { completeTask, createTask } from "@/lib/actions/tasks";

// The small forms on a contact's page. Each sends one action, then refreshes the page's server data in place.

export function NoteForm({ clientId, contactId }: { clientId: number; contactId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get("body") ?? "");
    const saved = await submit(() => addNote({ client_id: clientId, contact_id: contactId, body }));
    if (saved) {
      form.reset();
      router.refresh();
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextAreaField label="Note" id="body" error={fieldErrors.body ?? fieldErrors.contact_id} />
      <FormError id="note-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Add note</Button>
      </div>
    </form>
  );
}

export function TaskForm({ clientId, contactId }: { clientId: number; contactId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const due = String(data.get("due_at") ?? "");
    // The date box holds local time without a zone; the action wants an instant.
    const saved = await submit(() =>
      createTask({ client_id: clientId, contact_id: contactId, title: String(data.get("title") ?? ""), due_at: due ? new Date(due).toISOString() : null }),
    );
    if (saved) {
      form.reset();
      router.refresh();
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-wrap items-start gap-3">
      <TextField label="Task" id="title" autoComplete="off" error={fieldErrors.title} />
      <TextField label="Due (optional)" id="due_at" type="datetime-local" error={fieldErrors.due_at} />
      <div className="flex flex-col gap-1.5">
        <Button type="submit" disabled={busy} className="mt-6">Add task</Button>
      </div>
      <FormError id="task-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
    </form>
  );
}

export function DoneButton({ taskId, title }: { taskId: number; title: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        aria-label={`Mark done: ${title}`}
        onClick={async () => {
          if (await submit(() => completeTask(taskId))) router.refresh();
        }}
      >
        Mark done
      </Button>
      <FormError id={`done-error-${taskId}`} message={error} />
    </>
  );
}

export function ConsentForm({ contactId }: { contactId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? "");
    const saved = await submit(() =>
      recordConsent(
        contactId,
        text("channel") as "sms" | "email" | "voice",
        text("purpose") as "marketing" | "transactional",
        text("status") as "granted" | "revoked",
        text("source"),
        text("evidence"),
      ),
    );
    if (saved) {
      form.reset();
      router.refresh();
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-wrap items-start gap-3">
      <SelectField label="Channel" id="channel" defaultValue="sms" error={fieldErrors.channel}>
        <option value="sms">Text message</option>
        <option value="email">Email</option>
        <option value="voice">Voice call</option>
      </SelectField>
      <SelectField label="Purpose" id="purpose" defaultValue="marketing" error={fieldErrors.purpose}>
        <option value="marketing">Marketing</option>
        <option value="transactional">Transactional</option>
      </SelectField>
      <SelectField label="Status" id="status" defaultValue="granted" error={fieldErrors.status}>
        <option value="granted">Granted</option>
        <option value="revoked">Revoked</option>
      </SelectField>
      <TextField label="Source (optional)" id="source" autoComplete="off" error={fieldErrors.source} />
      <TextField label="Evidence (optional)" id="evidence" autoComplete="off" error={fieldErrors.evidence} />
      <Button type="submit" disabled={busy} className="mt-6">Record consent</Button>
      <FormError id="consent-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
    </form>
  );
}
