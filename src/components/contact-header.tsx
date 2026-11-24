"use client";

import { ListTodo, MessageSquareText, NotebookPen } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { DeleteContactDialog } from "@/components/delete-contact-button";
import { RecordHeader } from "@/components/record-header";

// A contact's page header (Task 98-2b): Send a message (primary), Add note, New task, and ⋮ with Edit contact, Change time zone and Delete
// contact. The forms come from the server page; this only arranges them. `message` null: no Send a message (a demo client's contact, DS-7).
export function ContactHeader({ clientId, contactId, name, meta, message, note, task, edit, timezone }: {
  clientId: number;
  contactId: number;
  name: string;
  meta?: ReactNode;
  message: ReactNode;
  note: ReactNode;
  task: ReactNode;
  edit: ReactNode;
  timezone: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <RecordHeader
        back={{ href: `/clients/${clientId}/contacts`, label: "Contacts" }}
        title={name}
        meta={meta}
        primary="message"
        buttons={["note", "task"]}
        panels={[
          ...(message === null ? [] : [{ key: "message", label: "Send a message", title: "Send a message", icon: <MessageSquareText aria-hidden="true" />, content: message }]),
          { key: "note", label: "Add note", title: "Add a note", icon: <NotebookPen aria-hidden="true" />, content: note },
          { key: "task", label: "New task", title: "New task", icon: <ListTodo aria-hidden="true" />, content: task },
          { key: "edit", label: "Edit contact", title: "Edit contact", content: edit },
          { key: "timezone", label: "Change time zone", title: "Change time zone", content: timezone },
        ]}
        menuLabel={`More actions for ${name}`}
        menu={[
          { label: "Edit contact", panel: "edit" },
          { label: "Change time zone", panel: "timezone" },
          { label: "Delete contact", destructive: true, run: () => dialog.current?.showModal() },
        ]}
      />
      <DeleteContactDialog dialog={dialog} clientId={clientId} contactId={contactId} name={name} />
    </>
  );
}
