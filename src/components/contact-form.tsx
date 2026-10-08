"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { CustomFieldInput, type FieldDef } from "@/components/custom-field-input";
import { FormError, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { createContact } from "@/lib/actions/contacts";

export function ContactForm({ clientId, fields, tagOptions }: { clientId: number; fields: FieldDef[]; tagOptions: string[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const custom = Object.fromEntries(
      fields.map((def) => [def.key, def.type === "multi-select" ? form.getAll(`custom.${def.key}`) : text(`custom.${def.key}`)]),
    );
    const created = await submit(async () => {
      if (!["first_name", "last_name", "email", "phone"].some((name) => text(name).trim())) {
        return { ok: false, error: "Enter a name, an email or a phone number." };
      }
      return createContact({
        client_id: clientId,
        first_name: text("first_name"),
        last_name: text("last_name"),
        email: text("email"),
        phone: text("phone"),
        source: text("source"),
        tags: text("tags").split(",").map((tag) => tag.trim()).filter(Boolean),
        custom,
      });
    }, true);
    if (created) router.push(`/clients/${clientId}/contacts/${created.id}`);
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      <TextField label="First name" id="first_name" autoComplete="off" error={fieldErrors.first_name} />
      <TextField label="Last name" id="last_name" autoComplete="off" error={fieldErrors.last_name} />
      <TextField label="Email" id="email" type="email" autoComplete="off" error={fieldErrors.email} />
      <TextField label="Phone" id="phone" type="tel" autoComplete="off" error={fieldErrors.phone} />
      <TextField label="Source" id="source" autoComplete="off" error={fieldErrors.source} />
      <div className="flex flex-col gap-1.5">
        <TextField label="Tags (separated by commas)" id="tags" autoComplete="off" error={fieldErrors.tags} />
        {tagOptions.length > 0 && <p className="text-sm text-muted-foreground">Tags this client uses: {tagOptions.join(", ")}</p>}
      </div>
      {fields.length > 0 && (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 font-medium">Custom fields</legend>
          {fields.map((def) => (
            <CustomFieldInput key={def.key} def={def} error={fieldErrors[`custom.${def.key}`]} />
          ))}
        </fieldset>
      )}
      <FormError id="form-error" message={error} />
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save contact"}
        </Button>
      </div>
    </form>
  );
}
