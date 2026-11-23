"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { CustomFieldInput } from "@/components/custom-field-input";
import { TagPicker } from "@/components/tag-picker";
import { FormError, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button, buttonVariants } from "@/components/ui/button";
import { createContact, updateContact } from "@/lib/actions/contacts";
import type { FieldDef } from "@/lib/fields/form";

// What the form starts with when it edits a contact: text for every input (see customFormValue for the custom ones).
export type ContactValues = {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  source: string;
  address_street: string;
  address_city: string;
  address_state: string;
  address_zip: string;
  date_of_birth: string;
  website: string;
  tags: string[];
  custom: Record<string, string | string[]>;
};

type Props = {
  clientId: number;
  fields: FieldDef[];
  tagOptions: string[];
  /** Set to edit this contact instead of creating one. */
  edit?: { contactId: number; values: ContactValues; onSaved: () => void };
  /** Task SEC-1: a funding or credit-repair client's contact keeps its date of birth in the vault (the database refuses it here, FN013). */
  dobInVault?: boolean;
};

// Creates a contact, or edits one. An edit sends every field: a blank clears it, and custom values merge over the
// stored ones (a blank removes that key), so other stored keys are untouched. Task QF-2 (QA-1 C2): Add contact first checks the client's
// contacts for the same email or phone and, when one has it, says whose it is with "Open their page" and "Add anyway" (which saves as typed).
export function ContactForm({ clientId, fields, tagOptions, edit, dobInVault = false }: Props) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [duplicate, setDuplicate] = useState<number | null>(null);
  const start = edit?.values;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await save(event.currentTarget, false);
  }

  async function save(element: HTMLFormElement, anyway: boolean) {
    setDuplicate(null);
    const form = new FormData(element);
    const text = (name: string) => String(form.get(name) ?? "");
    const custom = Object.fromEntries(
      fields.map((def) => [def.key, def.type === "multi-select" ? form.getAll(`custom.${def.key}`) : text(`custom.${def.key}`)]),
    );
    const saved = await submit(async () => {
      if (!["first_name", "last_name", "email", "phone"].some((name) => text(name).trim())) {
        return { ok: false, error: "Enter a name, an email or a phone number." };
      }
      const values = {
        client_id: clientId,
        first_name: text("first_name"),
        last_name: text("last_name"),
        email: text("email"),
        phone: text("phone"),
        source: text("source"),
        address_street: text("address_street"),
        address_city: text("address_city"),
        address_state: text("address_state"),
        address_zip: text("address_zip"),
        ...(!dobInVault && { date_of_birth: text("date_of_birth") }), // left out, an edit never clears a date saved before
        website: text("website"),
        tags: form.getAll("tags").map((tag) => String(tag).trim()).filter(Boolean),
        custom,
      };
      if (edit) return updateContact({ ...values, id: edit.contactId });
      const result = await createContact({ ...values, anyway });
      if (!result.ok && result.duplicate) setDuplicate(result.duplicate);
      return result;
    }, !edit);
    if (!saved) return;
    if (edit) {
      router.refresh();
      edit.onSaved();
    } else {
      router.push(`/clients/${clientId}/contacts/${saved.id}`);
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">Enter at least a name, an email or a phone number.</p>
      <TextField label="First name" id="first_name" autoComplete="off" defaultValue={start?.first_name} error={fieldErrors.first_name} />
      <TextField label="Last name" id="last_name" autoComplete="off" defaultValue={start?.last_name} error={fieldErrors.last_name} />
      <TextField label="Email" id="email" type="email" autoComplete="off" defaultValue={start?.email} error={fieldErrors.email} />
      <TextField label="Phone" id="phone" type="tel" autoComplete="off" defaultValue={start?.phone} error={fieldErrors.phone} />
      <TextField label="Source" id="source" autoComplete="off" defaultValue={start?.source} error={fieldErrors.source} />
      {/* Task 34a (ghl-gaps #11): the address shows on the contact's invoices */}
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 font-medium">Address (shown on invoices)</legend>
        <TextField label="Street" id="address_street" autoComplete="off" maxLength={200} defaultValue={start?.address_street} error={fieldErrors.address_street} />
        <TextField label="City" id="address_city" autoComplete="off" maxLength={100} defaultValue={start?.address_city} error={fieldErrors.address_city} />
        <TextField label="State" id="address_state" autoComplete="off" maxLength={50} defaultValue={start?.address_state} error={fieldErrors.address_state} />
        <TextField label="ZIP code" id="address_zip" autoComplete="off" maxLength={20} defaultValue={start?.address_zip} error={fieldErrors.address_zip} />
      </fieldset>
      {dobInVault ? (
        <p className="text-sm text-muted-foreground">Date of birth is kept in the vault: save it under Numbers on the contact&apos;s page.</p>
      ) : (
        <TextField label="Date of birth" id="date_of_birth" type="date" defaultValue={start?.date_of_birth} error={fieldErrors.date_of_birth} />
      )}
      <TextField label="Website" id="website" autoComplete="off" inputMode="url" maxLength={2048} defaultValue={start?.website} error={fieldErrors.website} />
      <TagPicker id="tags" label="Tags" options={tagOptions} defaultValue={start?.tags} error={fieldErrors.tags ?? Object.entries(fieldErrors).find(([key]) => key.startsWith("tags."))?.[1]} />
      {fields.length > 0 && (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 font-medium">Custom fields</legend>
          {fields.map((def) => (
            <CustomFieldInput key={def.key} def={def} value={start?.custom[def.key]} error={fieldErrors[`custom.${def.key}`]} />
          ))}
        </fieldset>
      )}
      {duplicate === null ? (
        <FormError id="form-error" message={error} />
      ) : (
        <div role="alert" className="flex flex-col gap-3 rounded-md border border-warning/50 bg-warning-soft/40 p-3 text-sm">
          <p>{error}</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/clients/${clientId}/contacts/${duplicate}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Open their page
            </Link>
            <Button type="button" size="sm" disabled={busy} onClick={(event) => void save(event.currentTarget.form!, true)}>
              Add anyway
            </Button>
          </div>
        </div>
      )}
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : edit ? "Save changes" : "Save contact"}
        </Button>
      </div>
    </form>
  );
}
