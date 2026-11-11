"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { RowMenu } from "@/components/ui/row-menu";
import { useReorder } from "@/components/use-reorder";
import { useSubmit } from "@/components/use-submit";
import { removeStatus, renameStatus, reorderStatuses, restoreStatus, saveStatus } from "@/lib/actions/appointment-statuses";
import {
  type CustomStatus,
  MAX_STATUSES,
  removedWords,
  SETTABLE,
  type Settable,
  STATUS_NAME_MAX,
  STATUS_WORDS_SETTINGS as W,
  type Statuses as StatusBook,
  SUGGESTED,
  SYSTEM_NAMES,
  SYSTEM_STATUSES,
} from "@/lib/calendars/statuses";
import { CALENDAR_COLORS, type CalendarColor } from "@/lib/calendars/words";
import { ConfirmDelete, Modal, openModal, Swatch } from "./shared";

// The Statuses tab (Task R5d-4, D23): the client's own appointment statuses, in the order the status menus show them under each main status.
// New status (or one of the common ones in a click), Edit, Move up or down, Remove (deleted when no appointment has it, else archived: the
// appointments keep it) and Restore, in each row's ⋮. Below, how each main status reads on the client's screens (its stored value and what
// it does never change). Owners and admins only (the page shows it to them; the database refuses anyone else).
export function Statuses({ clientId, statuses }: { clientId: number; statuses: StatusBook }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<{ status: CustomStatus | null; n: number } | null>(null);
  const [removing, setRemoving] = useState<CustomStatus | null>(null);
  const [said, setSaid] = useState("");
  const { busy, error, submit } = useSubmit();
  const rows = statuses.custom;
  const live = rows.filter((s) => !s.archived);
  const full = live.length >= MAX_STATUSES;
  // fix round 1 (m2): only the statuses still offered move; an archived one keeps its place (after them) and has no Move
  const { move, error: moveError, announcement } = useReorder("status", live.map((s) => ({ id: s.id, name: s.name })), (ids) => reorderStatuses({ clientId, ids }));
  const nextSort = Math.min(1000, Math.max(-1, ...rows.map((s) => s.sort)) + 1);
  const missing = SUGGESTED.filter((s) => !rows.some((r) => r.name.toLowerCase() === s.name.toLowerCase()));

  useEffect(() => {
    if (editing) openModal(dialog);
  }, [editing]);
  const edit = (status: CustomStatus | null) => {
    setSaid("");
    setEditing({ status, n: (editing?.n ?? 0) + 1 });
  };
  async function addSuggested(s: (typeof SUGGESTED)[number]) {
    setSaid("");
    if (await submit(() => saveStatus({ clientId, name: s.name, color: s.color, under: s.under, sort: nextSort }))) setSaid(`Added ${s.name}.`);
  }
  async function restore(s: CustomStatus) {
    setSaid("");
    if (await submit(() => restoreStatus({ id: s.id }))) setSaid(`${s.name} is offered again.`);
  }

  const columns: DataColumn<CustomStatus>[] = [
    {
      header: "Status",
      phone: "title",
      cell: (s) => (
        <span className="inline-flex min-w-0 items-center gap-2">
          <Swatch color={s.color} />
          <button type="button" className="row-link min-h-6 text-left [overflow-wrap:anywhere]" onClick={() => edit(s)}>
            {s.name}
          </button>
        </span>
      ),
    },
    { header: W.under, phone: "meta", cell: (s) => statuses.names[s.under] },
    {
      header: "State",
      phone: "aside",
      cell: (s) => (
        <Chip tone={s.archived ? "neutral" : "success"} dot>
          {s.archived ? W.archived : "Offered"}
        </Chip>
      ),
    },
    {
      header: <span className="sr-only">Actions</span>,
      phone: "below",
      cell: (s) => {
        const at = live.indexOf(s);
        const more = `status-${s.id}-more`;
        return (
          <div className="relative z-10 flex items-center justify-end gap-0.5 max-md:justify-start">
            <Button variant="outline" size="sm" className="mr-1" aria-label={`Edit ${s.name}`} onClick={() => edit(s)}>
              Edit
            </Button>
            <RowMenu
              id={more}
              label={`More for ${s.name}`}
              items={[
                ...(s.archived
                  ? [{ label: "Restore", disabled: full, run: () => void restore(s) }]
                  : [
                      { label: "Move up", disabled: at === 0, run: () => void move(at, -1, more) },
                      { label: "Move down", disabled: at === live.length - 1, run: () => void move(at, 1, more) },
                    ]),
                // an archived one no appointment has any more is deleted by Remove (one still in use stays archived)
                { label: "Remove", destructive: true, opens: true, run: () => setRemoving(s) },
              ]}
            />
          </div>
        );
      },
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="meta max-w-prose">{W.intro}</p>
        <Button variant="outline" className="max-md:h-11 max-md:w-full" disabled={full} onClick={() => edit(null)}>
          <Plus aria-hidden="true" />
          {W.add}
        </Button>
      </div>
      {full && <p className="text-sm">{W.full}</p>}
      {missing.length > 0 && !full && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{W.suggested}</span>
          {missing.map((s) => (
            <Button key={s.name} type="button" variant="outline" size="sm" disabled={busy} onClick={() => void addSuggested(s)}>
              <Plus aria-hidden="true" />
              {s.name}
            </Button>
          ))}
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState icon={Plus} title={W.none}>{W.trigger}</EmptyState>
      ) : (
        <>
          <DataList caption="Your statuses" rows={rows} rowKey={(s) => s.id} columns={columns} />
          <p className="meta">{W.trigger}</p>
        </>
      )}
      <p role="status" className="meta min-h-5">{said || announcement}</p>
      <FormError id="status-row-error" message={error ?? moveError} />
      <MainNames clientId={clientId} names={statuses.names} />
      {editing && (
        <StatusDialog
          key={editing.n}
          dialog={dialog}
          clientId={clientId}
          status={editing.status}
          names={statuses.names}
          nextSort={nextSort}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setSaid(message);
            router.refresh();
          }}
        />
      )}
      {removing && (
        <ConfirmDelete
          title={`Remove ${removing.name}?`}
          body="If appointments have it, it is archived instead: they keep it, and it is no longer offered. Workflows started by it stop starting."
          action="Remove status"
          run={async () => {
            const result = await removeStatus({ id: removing.id });
            if (result.ok) setSaid(removedWords(removing.name, result.data.outcome));
            return result;
          }}
          onClosed={() => setRemoving(null)}
          onDeleted={() => {}}
        />
      )}
    </>
  );
}

function StatusDialog({ dialog, clientId, status, names, nextSort, onClose, onDone }: {
  dialog: RefObject<HTMLDialogElement | null>; clientId: number; status: CustomStatus | null; names: StatusBook["names"]; nextSort: number;
  onClose: () => void; onDone: (message: string) => void;
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [color, setColor] = useState<CalendarColor>(status?.color ?? "blue");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("status-name") ?? "").trim();
    const under = (status?.under ?? String(form.get("status-under") ?? "")) as Settable;
    const saved = await submit(() => saveStatus({ clientId, id: status?.id ?? null, name, color, under, sort: status?.sort ?? nextSort }));
    if (!saved) return;
    dialog.current?.close();
    onDone(status ? `Saved ${name}.` : `Added ${name}.`);
  }
  const err = (field: string) => fieldErrors[field] ?? null;
  return (
    <Modal dialog={dialog} title={status ? `Edit ${status.name}` : W.add} onClose={onClose}>
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
        <TextField label={W.name} id="status-name" autoComplete="off" maxLength={STATUS_NAME_MAX} defaultValue={status?.name ?? ""} error={err("name")} />
        <SelectField label={W.under} id="status-under" name="status-under" defaultValue={status?.under ?? "confirmed"} disabled={!!status} hint={W.underHint} error={err("under")}>
          {SETTABLE.map((s) => (
            <option key={s} value={s}>{names[s]}</option>
          ))}
        </SelectField>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">{W.color}</legend>
          <div className="flex flex-wrap gap-2">
            {CALENDAR_COLORS.map((c) => (
              <label key={c.key} className="flex size-11 cursor-pointer items-center justify-center rounded-full has-checked:ring-2 has-checked:ring-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
                <input type="radio" name="status-color" value={c.key} checked={color === c.key} onChange={() => setColor(c.key)} className="sr-only" />
                <span aria-hidden="true" className="size-6 rounded-full" style={{ background: c.swatch }} />
                <span className="sr-only">{c.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <FormError id="status-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Save status
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// How each main status reads on the client's screens (renameStatus); empty, or its usual name, puts it back.
function MainNames({ clientId, names }: { clientId: number; names: StatusBook["names"] }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [said, setSaid] = useState("");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaid("");
    const form = new FormData(event.currentTarget);
    const changed = SYSTEM_STATUSES.filter((s) => String(form.get(`rename-${s}`) ?? "").trim() !== (names[s] === SYSTEM_NAMES[s] ? "" : names[s]));
    for (const status of changed) {
      const name = String(form.get(`rename-${status}`) ?? "");
      if ((await submit(() => renameStatus({ clientId, status, name }))) === null) return;
    }
    setSaid(changed.length === 0 ? "Nothing changed." : "Names saved.");
  }
  return (
    <section aria-labelledby="main-statuses" className="card flex flex-col gap-3 p-5 max-md:px-4">
      <div>
        <h3 id="main-statuses" className="font-heading text-lg font-semibold">{W.main}</h3>
        <p className="meta">{`${W.mainHint} ${W.renameHint}`}</p>
      </div>
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {SYSTEM_STATUSES.map((s) => (
            <TextField
              key={s}
              id={`rename-${s}`}
              label={`${SYSTEM_NAMES[s]}: ${W.rename.toLowerCase()}`}
              autoComplete="off"
              maxLength={STATUS_NAME_MAX}
              defaultValue={names[s] === SYSTEM_NAMES[s] ? "" : names[s]}
            />
          ))}
        </div>
        <FormError id="rename-error" message={fieldErrors.name ?? error} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="outline" disabled={busy}>
            Save names
          </Button>
          <p role="status" className="meta">{said}</p>
        </div>
      </form>
    </section>
  );
}
