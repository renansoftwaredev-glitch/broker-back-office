"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import type { TeamOption } from "@/components/owner-form";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { addNote } from "@/lib/actions/activities";
import { saveContactTimezone } from "@/lib/actions/connections";
import { recordConsent } from "@/lib/actions/consents";
import { completeTask, createTask, updateTask } from "@/lib/actions/tasks";
import { isoToWallClock, NO_CONTACT_ZONE, wallClockToIso } from "@/lib/time";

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
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextAreaField label="Note" id="body" error={fieldErrors.body ?? fieldErrors.contact_id} />
      <FormError id="note-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Save note</Button>
      </div>
    </form>
  );
}

type TaskFormProps = { clientId: number; contactId?: number | null; opportunityId?: number | null; timeZone: string; userId: string };

// Adds a task to a contact, to an opportunity, or to both. It is assigned to the signed-in user unless "Assign to me" is cleared.
export function TaskForm({ clientId, contactId, opportunityId, timeZone, userId }: TaskFormProps) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const due = String(data.get("due_at") ?? "");
    // The box holds a wall-clock time. The page shows times in the client's zone, so that is the zone it is read in.
    const dueAt = due ? wallClockToIso(due, timeZone) : null;
    const saved = await submit(async () => {
      if (due && !dueAt) return { ok: false, error: "Check the highlighted fields.", fieldErrors: { due_at: "Enter a valid date and time" } };
      return createTask({
        client_id: clientId,
        contact_id: contactId,
        opportunity_id: opportunityId,
        title: String(data.get("new-task-title") ?? ""),
        due_at: dueAt,
        assignee_user_id: data.get("assign-me") ? userId : null,
      });
    });
    if (saved) {
      form.reset();
      router.refresh();
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-wrap items-start gap-3">
      {/* QF-2 review M4: an id of its own; the deal page also holds Send for signature's Title */}
      <TextField label="Task" id="new-task-title" autoComplete="off" error={fieldErrors.title} />
      <TextField label={`Due (optional, ${timeZone} time)`} id="due_at" type="datetime-local" error={fieldErrors.due_at} />
      <label className="mt-7 flex items-center gap-2 text-sm">
        <input type="checkbox" name="assign-me" defaultChecked />
        Assign to me
      </label>
      <Button type="submit" disabled={busy} className="mt-6">Add task</Button>
      <FormError id="task-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
    </form>
  );
}

export type EditableTask = { id: number; title: string; due_at: string | null; assignee_user_id: string | null };

// Task 86: an open task's title, due date (in the client's time zone) and assignee. Only what changed is sent; the database writes the
// timeline line. It sits in a disclosure, which closes once the change is saved. Field ids carry the task's id: a list shows several.
export function TaskEditForm({ clientId, task, timeZone, team }: { clientId: number; task: EditableTask; timeZone: string; team: TeamOption[] }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const at = (name: string) => `task-${task.id}-${name}`;
  const due = task.due_at ? isoToWallClock(task.due_at, timeZone) : "";
  const left = task.assignee_user_id !== null && !team.some((m) => m.userId === task.assignee_user_id);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = String(data.get(at("title")) ?? "");
    const dueText = String(data.get(at("due")) ?? "");
    const assignee = String(data.get(at("assignee")) ?? "") || null;
    const dueAt = dueText ? wallClockToIso(dueText, timeZone) : null;
    const saved = await submit(async () => {
      if (dueText && !dueAt) return { ok: false, error: "Check the highlighted fields.", fieldErrors: { due_at: "Enter a valid date and time" } };
      return updateTask({
        client_id: clientId,
        id: task.id,
        ...(title.trim() !== task.title ? { title } : {}),
        ...(dueText !== due ? { due_at: dueAt } : {}),
        ...(assignee !== task.assignee_user_id ? { assignee_user_id: assignee } : {}),
      });
    });
    if (saved) {
      close();
      router.refresh();
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      {/* labels unlike the New task form's, so each field keeps a name of its own on a page that shows both */}
      <TextField label="Title" id={at("title")} defaultValue={task.title} autoComplete="off" error={fieldErrors.title} />
      <TextField label={`Due date (optional, ${timeZone} time)`} id={at("due")} type="datetime-local" defaultValue={due} error={fieldErrors.due_at} />
      <SelectField label="Assigned to" id={at("assignee")} defaultValue={task.assignee_user_id ?? ""} error={fieldErrors.assignee_user_id}>
        <option value="">Nobody</option>
        {left && <option value={task.assignee_user_id ?? ""}>Someone no longer on this client</option>}
        {team.map((m) => (
          <option key={m.userId} value={m.userId}>{m.email}</option>
        ))}
      </SelectField>
      <FormError id={at("error")} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Save task</Button>
      </div>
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
        text("consent-channel") as "sms" | "email" | "voice",
        text("consent-purpose") as "marketing" | "transactional",
        text("consent-status") as "granted" | "revoked",
        text("consent-source"),
        text("consent-evidence"),
      ),
    );
    if (saved) {
      form.reset();
      router.refresh();
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-wrap items-start gap-3">
      <SelectField label="Channel" id="consent-channel" defaultValue="sms" error={fieldErrors.channel}>
        <option value="sms">Text message</option>
        <option value="email">Email</option>
        <option value="voice">Voice call</option>
      </SelectField>
      <SelectField label="Purpose" id="consent-purpose" defaultValue="marketing" error={fieldErrors.purpose}>
        <option value="marketing">Marketing</option>
        <option value="transactional">Transactional</option>
      </SelectField>
      <SelectField label="Status" id="consent-status" defaultValue="granted" error={fieldErrors.status}>
        <option value="granted">Granted</option>
        <option value="revoked">Revoked</option>
      </SelectField>
      <TextField label="Source (optional)" id="consent-source" autoComplete="off" error={fieldErrors.source} />
      <TextField label="Evidence (optional)" id="consent-evidence" autoComplete="off" error={fieldErrors.evidence} />
      <Button type="submit" disabled={busy} className="mt-6">Record consent</Button>
      <FormError id="consent-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
    </form>
  );
}

// The contact's own time zone, which decides when texts may go. `zones` comes from the server (the list the action checks), so the page
// and the check agree; a stored zone outside it stays selectable until it is changed.
export function TimezoneForm({ contactId, timezone, zones }: { contactId: number; timezone: string | null; zones: readonly string[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const zone = String(new FormData(event.currentTarget).get("timezone") ?? "");
    setStatus("");
    if (await submit(() => saveContactTimezone({ contact_id: contactId, timezone: zone }))) {
      setStatus(zone ? `Saved: ${zone.replaceAll("_", " ")}.` : "Saved: not set.");
      router.refresh();
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <SelectField label="Time zone" id="timezone" defaultValue={timezone ?? ""} error={fieldErrors.timezone} hint={NO_CONTACT_ZONE}>
        <option value="">Not set</option>
        {[...(timezone && !zones.includes(timezone) ? [timezone] : []), ...zones].map((zone) => (
          <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>
        ))}
      </SelectField>
      <FormError id="timezone-form-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
      <div>
        <Button type="submit" disabled={busy}>Save time zone</Button>
      </div>
    </form>
  );
}
