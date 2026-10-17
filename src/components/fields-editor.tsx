"use client";

import { Collapsible } from "@/components/collapsible";
import { FieldForm, type FieldRow } from "@/components/field-form";
import { MoveButtons } from "@/components/move-buttons";
import { FormError } from "@/components/text-field";
import { useReorder } from "@/components/use-reorder";
import { reorderFields } from "@/lib/actions/settings";
import { type FieldObject, fieldTypeLabel } from "@/lib/settings/labels";

// One object's custom fields (contact, company or opportunity), in the order its forms show them. `readOnly` (staff): the fields as text,
// with no controls.
export function FieldsEditor({
  clientId, object, title, fields, readOnly,
}: { clientId: number; object: FieldObject; title: string; fields: FieldRow[]; readOnly: boolean }) {
  const { move, error, announcement } = useReorder(`field-${object}`, fields.map((f) => ({ id: f.id, name: f.label })), (ids) =>
    reorderFields({ client_id: clientId, object, ids }),
  );
  const takenKeys = fields.map((f) => f.key);
  return (
    <section aria-labelledby={`${object}-fields`} className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id={`${object}-fields`} className="section-title">{title}</h2>
      <p role="status" className="sr-only">{announcement}</p>
      <FormError id={`${object}-fields-error`} message={error} />
      {fields.length === 0 ? (
        <p className="meta">No {object} fields yet.</p>
      ) : (
        <ul aria-labelledby={`${object}-fields`} className="flex flex-col gap-3">
          {fields.map((field, index) => (
            <li key={field.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-4">
              <div className="min-w-0">
                <h3 className="font-medium break-words">{field.label}</h3>
                {/* Task 98-4e (audit S7): the key is for imports and other tools, so it waits behind Details, on the type's own line */}
                <div className="flex flex-wrap items-start gap-x-3 text-sm text-muted-foreground">
                  <span>
                    {fieldTypeLabel(field.type)}
                    {field.required ? ", required" : ""}
                  </span>
                  <details>
                    <summary aria-label={`Details of ${field.label}`} className="w-fit cursor-pointer rounded-sm underline-offset-4 hover:text-foreground hover:underline">
                      Details
                    </summary>
                    <p className="mt-1 break-words text-foreground">
                      Key <code>{field.key}</code>
                    </p>
                  </details>
                </div>
                {field.options.length > 0 && <p className="text-sm break-words">Options: {field.options.join(", ")}</p>}
              </div>
              {!readOnly && (
                <>
                  <MoveButtons prefix={`field-${object}`} id={field.id} name={field.label} index={index} count={fields.length} onMove={move} />
                  <div className="basis-full">
                    <Collapsible flat title={`Edit ${field.label}`}>
                      <FieldForm clientId={clientId} object={object} takenKeys={takenKeys} field={field} />
                    </Collapsible>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <Collapsible flat title={`Add ${object} field`}>
          <FieldForm clientId={clientId} object={object} takenKeys={takenKeys} />
        </Collapsible>
      )}
    </section>
  );
}
