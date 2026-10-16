"use client";

import { useRouter } from "next/navigation";
import type { FormEvent, ReactNode } from "react";
import type { ActionResult } from "@/lib/actions/result";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { CustomFieldInput } from "@/components/custom-field-input";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { createOpportunity, updateOpportunity } from "@/lib/actions/opportunities";
import type { FieldDef } from "@/lib/fields/form";
import { toCents } from "@/lib/money";

/** The open stages a new deal can start in, grouped by pipeline. */
export type StageGroup = { pipelineId: number; pipeline: string; stages: { id: number; name: string }[] };

/** What the form starts with when it edits a deal: text for every input (value in dollars, see customFormValue). */
export type OpportunityValues = { name: string; value: string; custom: Record<string, string | string[]> };

type Props = {
  clientId: number;
  fields: FieldDef[];
  /** Create: the deal starts in one of these stages, linked to this contact. On the board's New deal (Task 98-2d) the contact is chosen in
   *  the form instead: `picker` is drawn first, and `contact` says which one, making a new contact first when one was typed. `onCreated`
   *  runs once the deal is saved. */
  create?: {
    contactId: number | null;
    groups: StageGroup[];
    picker?: ReactNode;
    contact?: (data: FormData) => Promise<ActionResult<{ id: number | null }>>;
    onCreated?: (name: string) => void;
  };
  /** Edit this deal instead. Its stage changes only through a move. */
  edit?: { id: number; values: OpportunityValues; onSaved: () => void };
};

const ID_PREFIX = "opp-"; // the contact page also holds the contact's own custom fields

// Creates a deal, or edits one. An edit sends every field: a blank value is 0 and a blank custom field is removed.
export function OpportunityForm({ clientId, fields, create, edit }: Props) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const start = edit?.values;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? "");
    const custom = Object.fromEntries(
      fields.map((def) => {
        const name = `${ID_PREFIX}custom.${def.key}`;
        return [def.key, def.type === "multi-select" ? data.getAll(name) : text(name)];
      }),
    );
    const amount = text("opp-value").trim();
    const cents = amount === "" ? 0 : toCents(amount);
    const saved = await submit(async () => {
      if (cents === null) return { ok: false, error: "Check the highlighted fields.", fieldErrors: { value_cents: "Enter an amount like 1250.50" } };
      const name = text("opp-name");
      if (edit) return updateOpportunity({ client_id: clientId, id: edit.id, name, value_cents: cents, custom });
      const stageId = Number(text("opp-stage"));
      const group = create?.groups.find((g) => g.stages.some((s) => s.id === stageId));
      if (!create || !group) return { ok: false, error: "Check the highlighted fields.", fieldErrors: { stage_id: "Choose a stage" } };
      // the deal's own required words are checked before a new contact is made, so a slip never leaves a contact behind (98-2 review M-1)
      if (create.contact && !name.trim()) return { ok: false, error: "Check the highlighted fields.", fieldErrors: { name: "Enter a name" } };
      const chosen = create.contact ? await create.contact(data) : ({ ok: true, data: { id: create.contactId } } as const);
      if (!chosen.ok) return chosen;
      return createOpportunity({
        client_id: clientId,
        pipeline_id: group.pipelineId,
        stage_id: stageId,
        contact_id: chosen.data.id,
        name,
        value_cents: cents,
        custom,
      });
    });
    if (!saved) return;
    if (edit) {
      router.refresh();
      edit.onSaved();
    } else {
      const made = text("opp-name").trim();
      form.reset();
      router.refresh();
      create?.onCreated?.(made);
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      {create?.picker}
      <TextField label="Deal name" id="opp-name" autoComplete="off" defaultValue={start?.name} error={fieldErrors.name} />
      <TextField label="Value (USD)" id="opp-value" inputMode="decimal" autoComplete="off" defaultValue={start?.value} error={fieldErrors.value_cents} />
      {create && (
        <SelectField label="Pipeline and stage" id="opp-stage" error={fieldErrors.stage_id ?? fieldErrors.pipeline_id}>
          {create.groups.map((group) => (
            <optgroup key={group.pipelineId} label={group.pipeline}>
              {group.stages.map((stage) => (
                <option key={stage.id} value={stage.id}>{stage.name}</option>
              ))}
            </optgroup>
          ))}
        </SelectField>
      )}
      {fields.map((def) => (
        <CustomFieldInput key={def.key} def={def} idPrefix={ID_PREFIX} value={start?.custom[def.key]} error={fieldErrors[`custom.${def.key}`]} />
      ))}
      <FormError id="opp-form-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>{edit ? "Save changes" : "Add deal"}</Button>
      </div>
    </form>
  );
}

type EditProps = { clientId: number; fields: FieldDef[]; id: number; values: OpportunityValues };

// The form inside the disclosure (or the deal page header's panel, Task 98-2c): once the changes are saved it closes and focus returns to
// what opened it.
export function EditDealForm({ id, values, ...rest }: EditProps) {
  const close = useCloseCollapsible();
  return <OpportunityForm {...rest} edit={{ id, values, onSaved: close }} />;
}

// The edit form behind a disclosure, closed again once the changes are saved.
export function EditOpportunity(props: EditProps) {
  return (
    <Collapsible title="Edit deal">
      <EditDealForm {...props} />
    </Collapsible>
  );
}
