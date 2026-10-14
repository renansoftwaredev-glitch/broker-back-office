"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { updateContact } from "@/lib/actions/contacts";
import { updateOpportunity } from "@/lib/actions/opportunities";

/** A person who can own or be assigned a record of the client (getClientTeam), named by their email. */
export type TeamOption = { userId: string; email: string };

type Props = { clientId: number; record: { contactId: number } | { dealId: number }; owner: string | null; team: TeamOption[] };

// Task 86: who owns a contact or a deal. The choices are the people who reach the client, and No owner. An owner who has since left the
// client is shown as such until someone else is chosen (saving them again would be refused).
export function OwnerForm({ clientId, record, owner, team }: Props) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const left = owner !== null && !team.some((m) => m.userId === owner);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosen = String(new FormData(event.currentTarget).get("owner") ?? "") || null;
    setStatus("");
    if (chosen === owner) {
      setStatus("No change to save.");
      return;
    }
    const change = { client_id: clientId, owner_user_id: chosen };
    const saved = await submit(() =>
      "contactId" in record ? updateContact({ ...change, id: record.contactId }) : updateOpportunity({ ...change, id: record.dealId }),
    );
    if (saved) {
      setStatus(chosen ? `Owner saved: ${team.find((m) => m.userId === chosen)?.email ?? ""}` : "Owner removed.");
      router.refresh();
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <SelectField label="Owner" id="owner" defaultValue={owner ?? ""} error={fieldErrors.owner_user_id}>
            <option value="">No owner</option>
            {left && <option value={owner}>Someone no longer on this client</option>}
            {team.map((m) => (
              <option key={m.userId} value={m.userId}>{m.email}</option>
            ))}
          </SelectField>
        </div>
        <Button type="submit" variant="outline" disabled={busy}>Save owner</Button>
      </div>
      <FormError id="owner-form-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}
