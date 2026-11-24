"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { createContact } from "@/lib/actions/contacts";
import { step1Schema } from "@/lib/funding/intake";

// the owner's answers, checked as the online application checks them (step1Schema), each refusal said of the owner
const ownerSchema = step1Schema.pick({ first_name: true, last_name: true, email: true, ownership_percent: true });
const FIELDS = ["first_name", "last_name", "email", "ownership_percent"] as const;

/**
 * Add an owner (Task F2-H, Should fix 2): on a phone file, staff add another owner to the deal's company with their share, in the fields
 * the online application writes (createContact: a contact of the company, custom ownership_percent), so Ask {owner} works on it. Any member
 * who reaches the client. The owner's line and their Ask show once the page reads them in.
 */
export function AddOwner({ clientId, companyId }: { clientId: number; companyId: number }) {
  const id = useId();
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [said, setSaid] = useState("");

  // `anyway`: the contact is made even though one with this email exists (createContact's own refusal offers it)
  async function save(anyway: boolean) {
    const form = formRef.current!;
    const data = new FormData(form);
    const checked = ownerSchema.safeParse(Object.fromEntries(FIELDS.map((k) => [k, String(data.get(k) ?? "").trim()])));
    setSaid("");
    if (!checked.success) {
      const found: Record<string, string> = {};
      for (const issue of checked.error.issues) found[String(issue.path[0])] ??= issue.message.replace("your", "the owner's");
      setErrors(found);
      queueMicrotask(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setErrors({});
    const { ownership_percent, ...person } = checked.data;
    const made = await submit(() => createContact({ client_id: clientId, company_id: companyId, ...person, custom: { ownership_percent }, anyway }));
    if (!made) return;
    form.reset();
    setSaid(`Added ${person.first_name}. Ask ${person.first_name} from the list above.`);
    router.refresh();
  }

  const shown: Record<string, string | undefined> = { ...errors, ...fieldErrors, ownership_percent: errors.ownership_percent ?? fieldErrors["custom.ownership_percent"] };
  const duplicate = !!error?.endsWith("Open their page, or add anyway."); // QF-2 (C2): a contact with this email exists
  return (
    <Collapsible flat title="Add an owner">
      <form
        ref={formRef}
        method="post"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
        className="flex flex-col gap-4"
      >
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <TextField label="First name" id={`${id}-first`} name="first_name" autoComplete="off" error={shown.first_name} />
          <TextField label="Last name" id={`${id}-last`} name="last_name" autoComplete="off" error={shown.last_name} />
          <TextField label="Email" id={`${id}-email`} name="email" type="email" autoComplete="off" error={shown.email} />
          <TextField
            label="Ownership (%)"
            id={`${id}-share`}
            name="ownership_percent"
            inputMode="numeric"
            error={shown.ownership_percent}
            hint="Owners with 20% or more sign their own copy."
          />
        </div>
        <FormError id={`${id}-error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
        <div className="flex flex-wrap gap-3 max-md:flex-col">
          <Button type="submit" disabled={busy} className="max-md:h-11">
            Add the owner
          </Button>
          {duplicate && (
            <Button type="button" variant="outline" disabled={busy} className="max-md:h-11" onClick={() => void save(true)}>
              Add anyway
            </Button>
          )}
        </div>
        <p role="status" className="text-sm empty:hidden">
          {said}
        </p>
      </form>
    </Collapsible>
  );
}
