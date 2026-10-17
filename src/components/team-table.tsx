"use client";

import { CircleCheck, Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ComponentProps, type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ClientChecklist, type ClientOption } from "@/components/client-checklist";
import { InviteMemberForm, inviteMessage, ROLE_LABELS } from "@/components/invite-member-form";
import { PageHeader } from "@/components/page-header";
import { FormError, SelectField } from "@/components/text-field";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { Button } from "@/components/ui/button";
import { RowMenu } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import { changeMemberRole, inviteMember, removeMember, setAssignments } from "@/lib/actions/team";
import { ROLES, type Role } from "@/lib/team/roles";

export type MemberRow = { memberId: number; email: string; role: Role; clientIds: number[]; confirmed: boolean };
type Done = (message: string) => void;

// A button that opens a modal <dialog> titled `title`. The browser traps focus in it, closes it on Escape and hands focus back to the
// button. The content is rendered only while the dialog is open, so each opening starts fresh; `children` gets `close`.
// `menu` (Task 98-4, audit S5): the action is a rare or destructive one, so it waits as the one item of a ⋮ with this name instead of a button
// in the row; its dialog then gives focus back to ⋮.
function DialogButton({
  title, label, menu, children, ...button
}: { title: string; label: string; menu?: string; children: (close: () => void) => ReactNode } & Omit<ComponentProps<typeof Button>, "children">) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  const close = () => setOpen(false);
  return (
    <>
      {menu ? (
        <RowMenu label={menu} items={[{ label, destructive: button.variant === "destructive", opens: true, run: () => setOpen(true) }]} />
      ) : (
        <Button type="button" variant="outline" size="sm" {...button} onClick={() => setOpen(true)}>
          {label}
        </Button>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        {open && (
          <div className="flex flex-col gap-4">
            <h2 id={titleId} className="section-title [overflow-wrap:anywhere]">{title}</h2>
            {children(close)}
          </div>
        )}
      </dialog>
    </>
  );
}

function Actions({ busy, label, onCancel, destructive = false }: { busy: boolean; label: string; onCancel: () => void; destructive?: boolean }) {
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
      <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={busy}>{label}</Button>
    </div>
  );
}

// A new role, never the current one (the database refuses an unchanged role, TR7). Owner only for owners. Nothing is chosen at first, so
// no role (least of all Owner) is given by pressing the button once; the action answers "Choose a role". Moving to staff asks for the
// clients they keep seeing; moving to owner or admin clears them. Exported for its test.
export function RoleForm({
  member, clients, canGiveOwner, onDone, onCancel,
}: { member: MemberRow; clients: ClientOption[]; canGiveOwner: boolean; onDone: Done; onCancel: () => void }) {
  const uid = useId();
  const options = ROLES.filter((role) => role !== member.role && (role !== "owner" || canGiveOwner));
  const [role, setRole] = useState<Role | "">("");
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clientIds = new FormData(event.currentTarget).getAll("clientIds").map(Number);
    // "" goes to the action as it is: its role check refuses it with "Choose a role".
    const saved = await submit(() => changeMemberRole({ memberId: member.memberId, role: role as Role, ...(role === "staff" ? { clientIds } : {}) }));
    if (saved && role) onDone(`Role of ${member.email} changed to ${ROLE_LABELS[role]}.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <p className="text-sm">Now: {ROLE_LABELS[member.role]}.</p>
      <SelectField label="New role" id={`${uid}-role`} value={role} onChange={(event) => setRole(event.target.value as Role | "")} error={fieldErrors.role}>
        <option value="">Choose a role</option>
        {options.map((value) => (
          <option key={value} value={value}>{ROLE_LABELS[value]}</option>
        ))}
      </SelectField>
      {role === "staff" && <ClientChecklist id={`${uid}-clients`} clients={clients} />}
      {(role === "owner" || role === "admin") && <p className="text-sm text-muted-foreground">Owners and admins see every client.</p>}
      <FormError id={`${uid}-error`} message={error && !fieldErrors.role ? error : null} />
      <Actions busy={busy} label="Change role" onCancel={onCancel} />
    </form>
  );
}

function AssignForm({ member, clients, onDone, onCancel }: { member: MemberRow; clients: ClientOption[]; onDone: Done; onCancel: () => void }) {
  const uid = useId();
  const { formRef, busy, error, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clientIds = new FormData(event.currentTarget).getAll("clientIds").map(Number);
    if (await submit(() => setAssignments({ memberId: member.memberId, clientIds }))) onDone(`Saved the clients ${member.email} can see.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <ClientChecklist id={`${uid}-clients`} clients={clients} checked={member.clientIds} />
      <FormError id={`${uid}-error`} message={error} />
      <Actions busy={busy} label="Save clients" onCancel={onCancel} />
    </form>
  );
}

function RemoveForm({ member, onDone, onCancel }: { member: MemberRow; onDone: Done; onCancel: () => void }) {
  const uid = useId();
  const { formRef, busy, error, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await submit(() => removeMember(member.memberId))) onDone(`${member.email} was removed from the team.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <p>They lose access to every client of the agency at once. Their account stays, so you can invite them again later.</p>
      <FormError id={`${uid}-error`} message={error} />
      <Actions busy={busy} label="Remove member" onCancel={onCancel} destructive />
    </form>
  );
}

// Sends the invite again to someone who never accepted it, with the role and clients they already have (no dialog: nothing changes).
function InviteAgain({ member, onDone }: { member: MemberRow; onDone: Done }) {
  const uid = useId();
  const { busy, error, submit } = useSubmit();

  async function onClick() {
    const sent = await submit(() => inviteMember({ email: member.email, role: member.role, clientIds: member.clientIds }));
    if (sent) onDone(inviteMessage(member.email, sent));
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Invite again: ${member.email}`} onClick={onClick}>
        Invite again
      </Button>
      <div className="basis-full">
        <FormError id={`${uid}-error`} message={error} />
      </div>
    </>
  );
}

// The agency's members (spec §7.9): email, role, the clients they can see, whether they accepted their invite, and what the caller may
// change. The caller's own row (`selfMemberId`, ruling TR8), owner rows an admin cannot touch (CR012) and the last owner (CR011) say why
// instead of offering a control. Every change is announced in the status line above the table.
export function TeamTable({
  members, clients, canGiveOwner, selfMemberId, head,
}: { members: MemberRow[]; clients: ClientOption[]; canGiveOwner: boolean; selfMemberId: number | null; head: { title: string; intro: string; meta: string } }) {
  const router = useRouter();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [status, setStatus] = useState("");
  const owners = members.filter((m) => m.role === "owner").length;
  const clientName = new Map(clients.map((c) => [c.id, c.name]));

  // `refocus`: the control that was used goes away (a removed row), so focus moves to the message. It moves in an effect, which runs after
  // the dialog's own (a child's effects run first): closing the dialog hands focus back to the button, and only then can it move on.
  const [refocused, setRefocused] = useState(0);
  useEffect(() => {
    if (refocused > 0) statusRef.current?.focus();
  }, [refocused]);
  const done = (close: () => void, refocus = false) => (message: string) => {
    close();
    setStatus(message);
    if (refocus) setRefocused((n) => n + 1);
    router.refresh();
  };

  const columns: DataColumn<MemberRow>[] = [
    { header: "Email", phone: "title", cell: (member) => <span className="font-medium [overflow-wrap:anywhere] md:whitespace-nowrap">{member.email}</span> },
    { header: "Role", phone: "aside", cell: (member) => ROLE_LABELS[member.role] },
    {
      header: "Clients they can see",
      phone: "below",
      cell: (member) => {
        const assigned = member.clientIds.map((id) => clientName.get(id)).filter(Boolean).join(", ");
        return <span className="[overflow-wrap:anywhere]">{member.role === "staff" ? assigned || "None yet" : "All clients"}</span>;
      },
    },
    {
      header: "Status",
      phone: "meta",
      cell: (member) => {
        const { Icon, text } = member.confirmed ? { Icon: CircleCheck, text: "Active" } : { Icon: Mail, text: "Invite sent" };
        return (
          <span className="inline-flex h-6 items-center gap-1 rounded-full bg-secondary px-2 text-xs font-medium whitespace-nowrap text-secondary-foreground">
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            {text}
          </span>
        );
      },
    },
    {
      header: "Manage",
      phone: "below",
      cell: (member) => {
        const isOwner = member.role === "owner";
        const locked =
          member.memberId === selfMemberId
            ? "This is you. Another owner or admin can change your role."
            : isOwner && !canGiveOwner
              ? "Only an owner can change or remove an owner."
              : isOwner && owners === 1
                ? "The agency needs at least one owner."
                : null;
        return locked ? (
          <span className="text-sm font-normal text-muted-foreground">{locked}</span>
        ) : (
          <div className="flex flex-wrap gap-2 font-normal">
            <DialogButton title={`Change the role of ${member.email}`} aria-label={`Change role of ${member.email}`} label="Change role">
              {(close) => <RoleForm member={member} clients={clients} canGiveOwner={canGiveOwner} onDone={done(close)} onCancel={close} />}
            </DialogButton>
            {member.role === "staff" && (
              <DialogButton title={`Clients ${member.email} can see`} aria-label={`Assign clients to ${member.email}`} label="Assign clients">
                {(close) => <AssignForm member={member} clients={clients} onDone={done(close)} onCancel={close} />}
              </DialogButton>
            )}
            <DialogButton title={`Remove ${member.email} from the team?`} menu={`More actions for ${member.email}`} label="Remove from the team" variant="destructive">
              {(close) => <RemoveForm member={member} onDone={done(close, true)} onCancel={close} />}
            </DialogButton>
            {!member.confirmed && <InviteAgain member={member} onDone={done(() => {})} />}
          </div>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        {...head}
        actions={
          <DialogButton title="Invite member" label="Invite member" variant="default" size="default">
            {(close) => <InviteMemberForm clients={clients} canGiveOwner={canGiveOwner} onInvited={done(close)} onCancel={close} />}
          </DialogButton>
        }
      />
      <div className="flex flex-col gap-3">
        <p ref={statusRef} role="status" tabIndex={-1} className="min-w-0 rounded-sm text-sm font-medium [overflow-wrap:anywhere]">
          {status}
        </p>
        <DataList caption="Team members" rows={members} rowKey={(member) => member.memberId} columns={columns} />
      </div>
    </div>
  );
}
