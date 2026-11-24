"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { upsertFieldDefinition } from "@/lib/actions/settings";
import { FIELD_TYPES, type FieldObject, type FieldType, fieldTypeLabel, hasOptions } from "@/lib/settings/labels";
import { keyFromName } from "@/lib/settings/keys";

export type FieldRow = { id: number; key: string; label: string; type: string; options: string[]; required: boolean };

// Adds a custom field, or (with `field`) edits one. The key and type are chosen when a field is added and fixed after that:
// stored values follow the type, and packs and imports refer to the key. An edit shows them as text, not as inputs.
export function FieldForm({ clientId, object, takenKeys, field }: { clientId: number; object: FieldObject; takenKeys: string[]; field?: FieldRow }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [type, setType] = useState(field?.type ?? "text");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(id(name)) ?? "");
    const label = text("label");
    const key = field?.key ?? (text("key").trim() || keyFromName(label, takenKeys));
    const saved = await submit(async () => {
      // A key that exists would make this an edit of that field.
      if (!field && takenKeys.includes(key)) return { ok: false, error: "Check the highlighted fields.", fieldErrors: { key: "A field with this key already exists" } };
      return upsertFieldDefinition({
        client_id: clientId,
        object,
        key,
        label,
        type: type as FieldType, // the select offers only these, and a stored type came from them
        options: hasOptions(type) ? text("options").split("\n") : undefined,
        required: data.get(id("required")) !== null,
      });
    });
    if (!saved) return;
    if (!field) {
      form.reset();
      setType("text");
    }
    router.refresh();
    close();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      {field ? (
        <p className="text-sm text-muted-foreground">
          Key: <code>{field.key}</code>. Type: {fieldTypeLabel(field.type)}. The key and type cannot be changed after the field is created. To use another type, add a new field.
        </p>
      ) : null}
      <TextField label="Label (required)" id={id("label")} autoComplete="off" defaultValue={field?.label} error={fieldErrors.label} />
      {field ? null : (
        <>
          <TextField
            label="Key (optional, lower case letters, numbers and underscores)"
            id={id("key")}
            autoComplete="off"
            error={fieldErrors.key}
            hint="Left blank, it is made from the label. A text field whose key is zip or ends in _zip or _zip_code, like home_zip, takes US ZIP codes only: 5 digits or ZIP+4."
          />
          <SelectField label="Type" id={id("type")} value={type} onChange={(event) => setType(event.target.value)} error={fieldErrors.type}>
            {FIELD_TYPES.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </SelectField>
        </>
      )}
      {hasOptions(type) ? (
        <TextAreaField label="Options (one per line)" id={id("options")} defaultValue={field?.options.join("\n")} error={fieldErrors.options} />
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name={id("required")} defaultChecked={field?.required} />
        Required
      </label>
      <FormError id={id("form-error")} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>{field ? "Save changes" : "Add field"}</Button>
      </div>
    </form>
  );
}
