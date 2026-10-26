"use client";

import { Code, Copy, FolderPlus, Plus, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { RowMenu } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import { deleteCalendarGroup, saveCalendarGroup } from "@/lib/actions/calendars";
import { CALENDAR_WORDS, embedCode, hasBookingPage, slugify } from "@/lib/calendars/words";
import { type CalendarRow, ConfirmDelete, type GroupRow, Modal, openModal } from "./shared";

// The Groups tab (Task R5c-1, GHL row D7): one link (/b/<client>/g/<group>) where customers pick one of several calendars, then book it as
// on its own page. New group, Edit (name, link name, description, on or off, its calendars), Copy link, Copy embed, and ⋮ (Turn off or
// on, Delete). A group whose calendars take no bookings shows the same "not available" page as any other link, and says so here.

const bookable = (c: CalendarRow) => c.active && hasBookingPage(c.type) && c.members.length > 0;
/** Why a calendar of a group books nothing (null when it books): off, nobody on it (fix round 1, m12), or its booking page is not built yet. */
export const groupCalendarNote = (c: Pick<CalendarRow, "type" | "active" | "members">): string | null =>
  !c.active ? "Off" : !hasBookingPage(c.type) ? CALENDAR_WORDS.bookingSoon : c.members.length === 0 ? CALENDAR_WORDS.noPeople : null;

export function Groups({ clientId, groups, calendars, groupBase }: { clientId: number; groups: GroupRow[]; calendars: CalendarRow[]; groupBase: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<{ group: GroupRow | null; n: number } | null>(null);
  const [deleting, setDeleting] = useState<GroupRow | null>(null);
  const [said, setSaid] = useState("");
  const { error, submit } = useSubmit();

  useEffect(() => {
    if (editing) openModal(dialog);
  }, [editing]);
  const edit = (group: GroupRow | null) => {
    setSaid("");
    setEditing({ group, n: (editing?.n ?? 0) + 1 });
  };
  const linkOf = (g: GroupRow) => `${groupBase}${g.slug}`;
  const inGroup = (g: GroupRow) => calendars.filter((c) => g.calendarIds.includes(c.id));
  async function copy(g: GroupRow, text: string, words: string) {
    try {
      await navigator.clipboard.writeText(text);
      setSaid(`${g.name}: ${words}`);
    } catch {
      setSaid(CALENDAR_WORDS.copyFailed);
    }
  }
  async function turn(g: GroupRow) {
    setSaid("");
    const saved = await submit(() =>
      saveCalendarGroup({ clientId, id: g.id, name: g.name, slug: g.slug, description: g.description ?? "", active: !g.active, calendarIds: g.calendarIds }),
    );
    if (saved) setSaid(`${g.name} is ${g.active ? "off" : "on"}.`);
  }

  const columns: DataColumn<GroupRow>[] = [
    {
      header: "Group and booking link",
      phone: "title",
      cell: (g) => (
        <div className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <button type="button" className="row-link min-h-6 text-left [overflow-wrap:anywhere]" onClick={() => edit(g)}>
              {g.name}
            </button>
          </span>
          <a href={linkOf(g)} target="_blank" rel="noopener" className="relative z-10 w-fit text-[0.8125rem] font-normal text-muted-foreground underline-offset-4 [overflow-wrap:anywhere] hover:underline max-md:text-xs">
            {linkOf(g).replace(/^https?:\/\//, "")}
          </a>
          {g.active && !inGroup(g).some(bookable) && (
            <span className="mt-1 flex w-fit items-start gap-1.5 text-[0.8125rem] font-medium text-warning">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              {CALENDAR_WORDS.groupEmpty}
            </span>
          )}
        </div>
      ),
    },
    {
      header: "Calendars",
      phone: "meta",
      className: "[overflow-wrap:anywhere]",
      cell: (g) => inGroup(g).map((c) => c.name).join(", ") || "None yet",
    },
    {
      header: "Status",
      phone: "aside",
      cell: (g) => (
        <Chip tone={g.active ? "success" : "neutral"} dot>
          {g.active ? "Active" : "Off"}
        </Chip>
      ),
    },
    {
      header: <span className="sr-only">Actions</span>,
      phone: "below",
      cell: (g) => (
        <div className="relative z-10 flex items-center justify-end gap-0.5 max-md:justify-start">
          <Button variant="outline" size="sm" className="mr-1" aria-label={`Edit ${g.name}`} onClick={() => edit(g)}>
            Edit
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Copy link to ${g.name}`} title="Copy link" onClick={() => void copy(g, linkOf(g), CALENDAR_WORDS.linkCopied)}>
            <Copy aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Copy embed code for ${g.name}`} title="Copy embed code" onClick={() => void copy(g, embedCode(linkOf(g), `Book with ${g.name}`), CALENDAR_WORDS.embedCopied)}>
            <Code aria-hidden="true" />
          </Button>
          <RowMenu
            label={`More for ${g.name}`}
            items={[
              { label: g.active ? "Turn off" : "Turn on", run: () => void turn(g) },
              { label: "Delete", destructive: true, opens: true, run: () => setDeleting(g) },
            ]}
          />
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="meta max-w-prose">{CALENDAR_WORDS.groupsIntro}</p>
        <Button variant="outline" className="max-md:h-11 max-md:w-full" onClick={() => edit(null)}>
          <Plus aria-hidden="true" />
          {CALENDAR_WORDS.newGroup}
        </Button>
      </div>
      {groups.length === 0 ? (
        <EmptyState icon={FolderPlus} title="No groups yet">{CALENDAR_WORDS.noGroups}</EmptyState>
      ) : (
        <DataList caption="Groups" rows={groups} rowKey={(g) => g.id} columns={columns} />
      )}
      <p role="status" className="meta min-h-5">{said}</p>
      <FormError id="group-row-error" message={error} />
      {editing && (
        <GroupDialog
          key={editing.n}
          dialog={dialog}
          clientId={clientId}
          group={editing.group}
          calendars={calendars}
          taken={groups.filter((g) => g.id !== editing.group?.id).map((g) => g.slug)}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setSaid(message);
            router.refresh();
          }}
        />
      )}
      {deleting && (
        <ConfirmDelete
          title={`Delete ${deleting.name}?`}
          body={CALENDAR_WORDS.groupDeleteBody}
          action="Delete group"
          run={() => deleteCalendarGroup({ id: deleting.id })}
          onClosed={() => setDeleting(null)}
          onDeleted={() => setSaid(`Deleted ${deleting.name}.`)}
        />
      )}
    </>
  );
}

function GroupDialog({ dialog, clientId, group, calendars, taken, onClose, onDone }: {
  dialog: RefObject<HTMLDialogElement | null>; clientId: number; group: GroupRow | null; calendars: CalendarRow[]; taken: string[]; onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [name, setName] = useState(group?.name ?? "");
  const [slug, setSlug] = useState(group?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(!!group);
  const [chosen, setChosen] = useState<number[]>(group?.calendarIds ?? []);
  const [active, setActive] = useState(group?.active ?? true);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const description = String(new FormData(event.currentTarget).get("group-description") ?? "");
    const saved = await submit(() => saveCalendarGroup({ clientId, id: group?.id ?? null, name, slug, description, active, calendarIds: chosen }));
    if (!saved) return;
    dialog.current?.close();
    onDone(group ? `Saved ${name.trim()}.` : `Made ${name.trim()}.`);
  }
  const err = (field: string) => fieldErrors[field] ?? null;
  return (
    <Modal dialog={dialog} wide title={group ? `Edit ${group.name}` : CALENDAR_WORDS.newGroup} onClose={onClose}>
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Name"
            id="group-name"
            autoComplete="off"
            maxLength={80}
            value={name}
            error={err("name")}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugTouched) setSlug(slugify(e.target.value));
            }}
          />
          <TextField
            label="Link name"
            id="group-slug"
            autoComplete="off"
            maxLength={60}
            value={slug}
            error={err("slug") ?? (taken.includes(slug) ? "Another group uses this link name." : null)}
            hint={CALENDAR_WORDS.slugHint}
            onChange={(e) => {
              setSlug(e.target.value);
              setSlugTouched(true);
            }}
          />
        </div>
        <TextAreaField label="Description (optional)" id="group-description" maxLength={1000} defaultValue={group?.description ?? ""} error={err("description")} />
        <fieldset className="flex flex-col gap-2" aria-describedby="group-calendars-hint">
          <legend className="mb-1 text-sm font-medium">{CALENDAR_WORDS.groupCalendars}</legend>
          <p id="group-calendars-hint" className="meta -mt-1">{CALENDAR_WORDS.groupCalendarsHint}</p>
          <ul className="flex flex-col divide-y rounded-lg border">
            {calendars.map((c) => (
              <li key={c.id} className="px-3 py-2">
                <label className="flex min-h-8 items-center gap-2 text-sm [overflow-wrap:anywhere]">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={chosen.includes(c.id)}
                    onChange={(e) => setChosen(e.target.checked ? [...chosen, c.id] : chosen.filter((id) => id !== c.id))}
                  />
                  <span>
                    {c.name}
                    {groupCalendarNote(c) && <span className="meta block">{groupCalendarNote(c)}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <FormError id="group-calendars-error" message={err("calendarIds")} />
        </fieldset>
        <div className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5">
          <input id="group-active" type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={active} aria-describedby="group-active-hint" onChange={(e) => setActive(e.target.checked)} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <label htmlFor="group-active" className="text-sm font-medium">On</label>
            <p id="group-active-hint" className="meta">{CALENDAR_WORDS.groupOff}</p>
          </div>
        </div>
        <FormError id="group-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Save group
          </Button>
        </div>
      </form>
    </Modal>
  );
}
