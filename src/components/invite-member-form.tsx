"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { ClientChecklist, type ClientOption } from "@/components/client-checklist";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type InviteResult, inviteMember } from "@/lib/actions/team";
import type { Role } from "@/lib/team/roles";

export const ROLE_LABELS: Record<Role, string> = { owner: "Owner", admin: "Admin", staff: "Staff" };

// What an invite did, in words. QF-3 SA1: the same words for every invite that goes through, whether the address is new, has an account
// or belongs to another agency, so an invite never tells whether an account exists.
export function inviteMessage(email: string, { outcome }: InviteResult) {
  if (outcome === "again") return `Invite sent again to ${email}.`;
  if (outcome === "member") return `${email} is already on the team.`;
  return `${email} is invited. Someone new gets an email to set a password. Someone with an account signs in with it.`;
}

// Adding a person in one form: their email, their role and, for staff, the clients they can see. Staff is the default (the least access);
// Owner is listed only for owners (`canGiveOwner`), since the database refuses it to admins. `onInvited` gets the message to announce.
export function InviteMemberForm({
  clients, canGiveOwner, onInvited, onCancel,
}: {
  clients: ClientOption[];
  canGiveOwner: boolean;
  onInvited: (message: string) => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const uid = useId();
  const [role, setRole] = useState<Role>("staff");
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get(`${uid}-email`) ?? "");
    const clientIds = data.getAll("clientIds").map(Number);
    const invited = await submit(() => inviteMember({ email, role, clientIds: role === "staff" ? clientIds : [] }));
    if (invited) onInvited(inviteMessage(email.trim(), invited));
    else router.refresh(); // a failed invite email keeps the member, so the table behind the dialog has a new row
  }

  const clientError = Object.entries(fieldErrors).find(([field]) => field.startsWith("clientIds"))?.[1];
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Email (required)" id={`${uid}-email`} type="email" autoComplete="off" spellCheck={false} error={fieldErrors.email} />
      <SelectField
        label="Role"
        id={`${uid}-role`}
        value={role}
        onChange={(event) => setRole(event.target.value as Role)}
        hint="Owners and admins see every client and manage settings and the team. Staff work only in the clients you check."
      >
        {(canGiveOwner ? (["owner", "admin", "staff"] as const) : (["admin", "staff"] as const)).map((value) => (
          <option key={value} value={value}>{ROLE_LABELS[value]}</option>
        ))}
      </SelectField>
      {role === "staff" && <ClientChecklist id={`${uid}-clients`} clients={clients} error={clientError} />}
      <FormError id={`${uid}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={busy}>Send invite</Button>
      </div>
    </form>
  );
}
