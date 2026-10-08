"use client";

import { useRef } from "react";
import { ContactForm, type ContactValues } from "@/components/contact-form";
import type { FieldDef } from "@/lib/fields/form";

// The contact's edit form behind a native disclosure: keyboard operable, and closed again (with focus back on its
// summary) once the changes are saved.
export function EditContact(props: { clientId: number; contactId: number; fields: FieldDef[]; tagOptions: string[]; values: ContactValues }) {
  const details = useRef<HTMLDetailsElement>(null);
  const { contactId, values, ...rest } = props;
  return (
    <details ref={details} className="rounded-lg border p-4">
      <summary className="cursor-pointer font-medium">Edit contact</summary>
      <div className="mt-4">
        <ContactForm
          {...rest}
          edit={{
            contactId,
            values,
            onSaved: () => {
              if (details.current) details.current.open = false;
              details.current?.querySelector("summary")?.focus();
            },
          }}
        />
      </div>
    </details>
  );
}
