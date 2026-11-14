"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { AppLink } from "@/components/app-link";
import { CustomFieldInput } from "@/components/custom-field-input";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { createGrantWorkspace } from "@/lib/actions/grant-workspaces";
import type { FieldDef } from "@/lib/fields/form";

export type StaffOption = { userId: string; email: string };
type Option = { id: number; name: string };

// The staff a workspace can have: the client's assigned staff (owners and admins reach every workspace, so they are not listed). Each box is
// named "staff"; the form reads the ticked ones. Also the overview's "Who works on it".
export function StaffChoices({ staff, chosen = [], error, disabled = false }: { staff: StaffOption[]; chosen?: string[]; error?: string | null; disabled?: boolean }) {
  if (staff.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No staff are assigned to this client yet, so only owners and admins work on it. Assign staff to the client on{" "}
        <AppLink href="/agency/team">Team</AppLink>.
      </p>
    );
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={error ? "staff-hint staff-error" : "staff-hint"} disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">Staff who work on it</legend>
      <p id="staff-hint" className="text-sm text-muted-foreground">
        Each person you tick is told, and sees it in Grant customers. Owners and admins see every grant workspace.
      </p>
      {staff.map((s) => (
        <label key={s.userId} className="flex min-h-8 items-center gap-2 text-sm [overflow-wrap:anywhere]">
          <input type="checkbox" name="staff" value={s.userId} defaultChecked={chosen.includes(s.userId)} className="size-4 shrink-0" />
          {s.email}
        </label>
      ))}
      <FormError id="staff-error" message={error ?? null} />
    </fieldset>
  );
}

const FIELDS = ["company.id", "primary_contact_id", "company.name", "company.contact.first_name", "company.contact.last_name", "company.contact.email", "company.contact.phone"];

// Add customer (spec §9.1): a company already in the CRM (with one of its contacts as the primary contact) or a new company and its contact,
// then the staff. `chosen`: the company of `?company=` (the contact page's Grants card) or the one picked here, with its contacts; picking
// another company reloads the page with it, so its contacts come from the server; until they arrive the form says so and cannot be sent.
// `fields`: the client's own required fields of a company and a contact, asked for a new one (named as the action names their refusals).
// On success the workspace's overview opens.
export function AddCustomerForm({ clientId, companies, chosen, staff, fields }: {
  clientId: number;
  companies: Option[];
  chosen: (Option & { contacts: Option[] }) | null;
  staff: StaffOption[];
  fields: { company: FieldDef[]; contact: FieldDef[] };
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [mode, setMode] = useState<"existing" | "new">(chosen ? "existing" : "new");
  const [picked, setPicked] = useState(chosen ? String(chosen.id) : "");
  const [duplicate, setDuplicate] = useState<number | null>(null);
  const loaded = chosen !== null && String(chosen.id) === picked; // its contacts are on the page
  const loading = mode === "existing" && picked !== "" && !loaded; // fix round 1 (M5)

  function pick(id: string) {
    setPicked(id);
    router.replace(id ? `?company=${id}` : "?", { scroll: false });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const people = form.getAll("staff").map(String);
    const contact = text("primary_contact_id");
    const custom = (prefix: string, defs: FieldDef[]) =>
      Object.fromEntries(defs.map((d) => [d.key, d.type === "multi-select" ? form.getAll(`${prefix}custom.${d.key}`) : text(`${prefix}custom.${d.key}`)]));
    const created = await submit(async () => {
      const result = await createGrantWorkspace(
        mode === "existing"
          ? { client_id: clientId, company: { id: Number(picked) }, ...(contact && { primary_contact_id: Number(contact) }), staff: people }
          : {
              client_id: clientId,
              company: {
                name: text("company.name"),
                custom: custom("company.", fields.company),
                contact: {
                  first_name: text("company.contact.first_name"),
                  last_name: text("company.contact.last_name"),
                  email: text("company.contact.email"),
                  phone: text("company.contact.phone"),
                  custom: custom("company.contact.", fields.contact),
                },
              },
              staff: people,
            },
      );
      setDuplicate(result.ok ? null : (result.duplicate ?? null));
      return result;
    }, true);
    if (created) router.push(`/clients/${clientId}/grants/customers/${created.workspace_id}`);
  }

  // a field error with no field of its own here (a field the client made required after the page loaded) is said with the form's error
  const shown = [...FIELDS, ...fields.company.map((d) => `company.custom.${d.key}`), ...fields.contact.map((d) => `company.contact.custom.${d.key}`)];
  const others = Object.entries(fieldErrors).filter(([key]) => !shown.includes(key) && !key.startsWith("staff")).map(([, words]) => words);
  const staffError = Object.entries(fieldErrors).find(([key]) => key.startsWith("staff"))?.[1];

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <fieldset className="flex min-w-0 flex-col gap-4">
        <legend className="mb-2 font-medium">Company</legend>
        {companies.length > 0 && (
          <div role="radiogroup" aria-label="Which company" className="flex flex-col gap-2">
            {(["existing", "new"] as const).map((value) => (
              <label key={value} className="flex min-h-8 items-center gap-2 text-sm">
                <input type="radio" name="mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="size-4" />
                {value === "existing" ? "A company already in the CRM" : "A new company"}
              </label>
            ))}
          </div>
        )}
        {mode === "existing" ? (
          <>
            <SelectField label="Company (required)" id="company.id" value={picked} onChange={(event) => pick(event.target.value)} error={fieldErrors["company.id"]}>
              <option value="">Choose a company</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            {loading && (
              <p role="status" className="text-sm text-muted-foreground">
                Loading contacts…
              </p>
            )}
            {loaded &&
              (chosen.contacts.length > 0 ? (
                <SelectField
                  key={chosen.id}
                  label="Primary contact (optional)"
                  id="primary_contact_id"
                  defaultValue={String(chosen.contacts[0]!.id)}
                  hint="Tasks about this customer's grants go to this person."
                  error={fieldErrors.primary_contact_id}
                >
                  {chosen.contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  <option value="">No primary contact</option>
                </SelectField>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {chosen.name} has no contact yet, so the workspace starts without a primary contact. Add one from the company&apos;s contact later.
                </p>
              ))}
          </>
        ) : (
          <>
            <TextField label="Company name (required)" id="company.name" autoComplete="off" required error={fieldErrors["company.name"]} />
            {fields.company.map((def) => (
              <CustomFieldInput key={def.key} def={def} idPrefix="company." error={fieldErrors[`company.custom.${def.key}`]} />
            ))}
            <fieldset className="flex min-w-0 flex-col gap-4">
              <legend className="mb-1 text-sm font-medium">Contact at the company</legend>
              <p className="-mt-2 text-sm text-muted-foreground">The primary contact: tasks about this customer&apos;s grants go to this person.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="First name (required)" id="company.contact.first_name" autoComplete="off" required error={fieldErrors["company.contact.first_name"]} />
                <TextField label="Last name (required)" id="company.contact.last_name" autoComplete="off" required error={fieldErrors["company.contact.last_name"]} />
                <TextField label="Email (optional)" id="company.contact.email" type="email" autoComplete="off" error={fieldErrors["company.contact.email"]} />
                <TextField label="Phone (optional)" id="company.contact.phone" type="tel" autoComplete="off" error={fieldErrors["company.contact.phone"]} />
              </div>
              {fields.contact.map((def) => (
                <CustomFieldInput key={def.key} def={def} idPrefix="company.contact." error={fieldErrors[`company.contact.custom.${def.key}`]} />
              ))}
            </fieldset>
          </>
        )}
      </fieldset>
      <StaffChoices staff={staff} error={staffError} />
      {error && (
        <div className="flex flex-col gap-1">
          <FormError id="form-error" message={[error, ...others].join(" ")} />
          {duplicate !== null && (
            <AppLink href={`/clients/${clientId}/contacts/${duplicate}`} className="w-fit text-sm">
              Open that contact
            </AppLink>
          )}
        </div>
      )}
      <div>
        <Button type="submit" disabled={busy || loading}>
          {busy ? "Adding…" : "Add customer"}
        </Button>
      </div>
    </form>
  );
}
