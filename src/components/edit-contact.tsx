"use client";

import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { ContactForm, type ContactValues } from "@/components/contact-form";
import type { FieldDef } from "@/lib/fields/form";

type Props = { clientId: number; contactId: number; fields: FieldDef[]; tagOptions: string[]; values: ContactValues };

// The form inside the disclosure: once the changes are saved the disclosure closes and focus returns to its summary.
function Form({ contactId, values, ...rest }: Props) {
  const close = useCloseCollapsible();
  return <ContactForm {...rest} edit={{ contactId, values, onSaved: close }} />;
}

// The contact's edit form behind a disclosure (keyboard operable), closed again once the changes are saved.
export function EditContact({ flat, ...props }: Props & { flat?: boolean }) {
  return (
    <Collapsible flat={flat} title="Edit contact">
      <Form {...props} />
    </Collapsible>
  );
}
