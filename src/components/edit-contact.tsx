"use client";

import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { ContactForm, type ContactValues } from "@/components/contact-form";
import type { FieldDef } from "@/lib/fields/form";

type Props = { clientId: number; contactId: number; fields: FieldDef[]; tagOptions: string[]; values: ContactValues; dobInVault?: boolean };

// The form inside the disclosure (or the contact page header's panel, Task 98-2b): once the changes are saved it closes and focus returns
// to what opened it.
export function EditContactForm({ contactId, values, ...rest }: Props) {
  const close = useCloseCollapsible();
  return <ContactForm {...rest} edit={{ contactId, values, onSaved: close }} />;
}

// The contact's edit form behind a disclosure (keyboard operable), closed again once the changes are saved.
export function EditContact({ flat, ...props }: Props & { flat?: boolean }) {
  return (
    <Collapsible flat={flat} title="Edit contact">
      <EditContactForm {...props} />
    </Collapsible>
  );
}
