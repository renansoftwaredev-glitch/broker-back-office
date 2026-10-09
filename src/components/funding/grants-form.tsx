"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { AppLink } from "@/components/app-link";
import { ROLE_LABELS } from "@/components/invite-member-form";
import { FormError } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { setClientGrant } from "@/lib/actions/grants";
import type { Role } from "@/lib/team/roles";

type GrantMember ={ userId: string; email: string; role: Role; money: boolean; vault: boolean };
type Grant = "money" | "vault";

const GRANTS: { grant: Grant; label: string }[] = [
  { grant: "money", label: "Money" },
  { grant: "vault", label: "Vault" },
];

// One grant of one staff member: a checkbox in a form of its own, sent as soon as it changes (one submit per change). The box is not
// controlled: it shows what was clicked and goes back when the change is refused. While a change is being saved, further clicks are
// ignored; the box is not disabled, because a disabled box loses keyboard focus.
function GrantToggle({ clientId, member, grant, label, onDone }: { clientId: number; member: GrantMember; grant: Grant; label: string; onDone: (message: string) => void }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = `grant-${grant}-${member.userId}-error`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const box = event.currentTarget.elements.namedItem("on") as HTMLInputElement;
    const on = box.checked;
    const done = await submit(() => setClientGrant({ client_id: clientId, user_id: member.userId, grant, on }));
    if (!done) {
      box.checked = !on;
      return;
    }
    onDone(on ? `Gave ${grant} access to ${member.email}.` : `Removed ${grant} access from ${member.email}.`);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-1">
      <label className="inline-flex min-h-8 items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="on"
          defaultChecked={member[grant]}
          aria-label={`${label} for ${member.email}`}
          aria-describedby={error ? errorId : undefined}
          aria-busy={busy}
          onClick={(event) => busy && event.preventDefault()}
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
          className="size-4 shrink-0 accent-primary"
        />
        {label}
      </label>
      <FormError id={errorId} message={error} />
    </form>
  );
}

// Who reaches the client and what they may open (Funding Task 1, spec §3). Owners and admins have full access; each staff member assigned
// to the client gets the money and vault grants one by one. Every change is announced in the status line above the table.
export function GrantsForm({ clientId, members }: { clientId: number; members: GrantMember[] }) {
  const [status, setStatus] = useState("");
  const staff = members.filter((m) => m.role === "staff");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Owners and admins have full access to every client. A staff member assigned to this client can also get Money (fees and commissions)
        or Vault (the client&apos;s stored documents and numbers) here. To assign someone to the client, use the{" "}
        <AppLink href="/agency/team">Team page</AppLink>.
      </p>
      <p role="status" className="min-h-5 text-sm font-medium [overflow-wrap:anywhere]">{status}</p>
      <div className="card overflow-x-auto">
        <table className="data-table">
          <caption className="sr-only">Access to this client</caption>
          <thead>
            <tr>
              {["Email", "Role", "Access"].map((heading) => (
                <th key={heading} scope="col">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.userId}>
                <th scope="row" className="font-medium [overflow-wrap:anywhere]">{member.email}</th>
                <td>{ROLE_LABELS[member.role]}</td>
                <td>
                  {member.role === "staff" ? (
                    <div className="flex flex-wrap gap-x-5 gap-y-1">
                      {GRANTS.map(({ grant, label }) => (
                        <GrantToggle key={grant} clientId={clientId} member={member} grant={grant} label={label} onDone={setStatus} />
                      ))}
                    </div>
                  ) : (
                    "Full access"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {staff.length === 0 && <p className="meta">No staff member is assigned to this client yet.</p>}
    </div>
  );
}
