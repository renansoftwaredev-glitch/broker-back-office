"use client";

import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { FilterRows } from "@/components/step-card";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { searchContacts } from "@/lib/actions/contacts";
import { type BulkSendPreview, type BulkSendSelection, type BulkSendWindow, previewBulkSend, startBulkSend } from "@/lib/actions/signing";
import { WEEKDAYS } from "@/lib/automation/describe";
import type { BuilderOptions } from "@/lib/automation/load";
import { formatCount } from "@/lib/format";
import type { SegmentFilter } from "@/lib/segments/schema";

// "Send to many" (Task 87, EN175): pick a template, pick who (contacts picked from a search, a saved list, or everyone who matches the
// contact list's own conditions), the hours emails may go, check who would get it and who is skipped, then send. Owners and admins send;
// staff see the check only. The selection and the search travel in request bodies, never in an address. Only the Send button sends (Enter
// in a field does not), and it is disabled while the request runs, so a double click makes one send.

const OFFLINE = "Could not reach the server. Check your connection and try again.";
const MAX = 500; // [A] signing_bulk_sends.total
const HOLD_MS = 400; // the check waits this long after the last change
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday to Sunday on screen; Sunday is 0
type Mode = "pick" | "list" | "match";
type Found = { id: number; name: string; email: string | null };

const many = (n: number, one: string, more: string) => `${formatCount(n)} ${n === 1 ? one : more}`;

export function BulkSendForm({
  clientId, templates, lists, fields, canSend,
}: {
  clientId: number;
  templates: { id: number; name: string; signers: string }[];
  lists: { id: number; name: string }[];
  fields: BuilderOptions["fields"];
  canSend: boolean;
}) {
  const router = useRouter();
  const [templateId, setTemplateId] = useState(templates.length === 1 ? String(templates[0]!.id) : "");
  const [mode, setMode] = useState<Mode>("pick");
  const [picked, setPicked] = useState<Map<number, Found>>(new Map());
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState("");
  const [listId, setListId] = useState("");
  const [filter, setFilter] = useState<SegmentFilter | undefined>(undefined);
  const [hours, setHours] = useState(true);
  const [days, setDays] = useState([1, 2, 3, 4, 5]);
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("17:00");
  // the check is kept with the template and selection it was made for, so a stale one is never shown while a new one runs (fix round 1, Minor 3)
  const [checked, setChecked] = useState<{ key: string; data: BulkSendPreview | null; note: string }>({ key: "", data: null, note: "" });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const sendRef = useRef<HTMLButtonElement>(null);

  const template = templates.find((t) => String(t.id) === templateId);
  const selection: BulkSendSelection | null =
    mode === "pick" ? (picked.size > 0 ? { ids: [...picked.keys()] } : null) : mode === "list" ? (listId ? { segment_id: Number(listId) } : null) : { filter: filter ?? { all: [] } };
  const key = template && selection ? JSON.stringify([template.id, selection]) : "";
  const sendHours: BulkSendWindow | null = hours ? { weekdays: [...days].sort((a, b) => a - b), start, end } : null;
  const windowError = !hours ? null : days.length === 0 ? "Choose at least one day to send on." : end <= start ? "Choose an end time after the start time." : null;

  // the check follows the template and the selection
  useEffect(() => {
    if (!key) return;
    let current = true;
    const timer = setTimeout(async () => {
      const [id, chosen] = JSON.parse(key) as [number, BulkSendSelection];
      const result = await previewBulkSend({ client_id: clientId, template_id: id, selection: chosen }).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (!current) return;
      setChecked({ key, data: result.ok ? result.data : null, note: result.ok ? "" : "fieldErrors" in result && result.fieldErrors ? "Finish the conditions to see who they hold." : result.error });
    }, HOLD_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, clientId]);

  // a refused send: focus goes back to the button once the request ends
  useEffect(() => {
    if (error && !pending) sendRef.current?.focus();
  }, [error, pending]);

  async function search() {
    setSearching(true);
    setSearchNote("");
    const result = await searchContacts(clientId, query.trim(), "", 0).catch(() => ({ ok: false as const, error: OFFLINE }));
    setSearching(false);
    if (!result.ok) return setSearchNote(result.error);
    setFound(result.data.contacts.map((c) => ({ id: c.id, name: c.name, email: c.email })));
    setSearchNote(`${many(result.data.contacts.length, "contact", "contacts")} found${result.data.hasMore ? ". Showing the first 50: type more of a name to narrow it" : ""}.`);
  }

  function toggle(contact: Found, on: boolean) {
    setPicked((before) => {
      const next = new Map(before);
      if (on) next.set(contact.id, contact);
      else next.delete(contact.id);
      return next;
    });
  }

  const preview = checked.key === key ? checked.data : null;
  const checkNote = checked.key === key ? checked.note : "";
  const ready = preview ? preview.total - preview.no_email - preview.duplicates : 0;
  const tooMany = (preview?.total ?? 0) > MAX || (mode === "pick" && picked.size > MAX);

  function send() {
    if (pending || !template || !selection) return;
    if (windowError) return setError(windowError);
    setError(null);
    setFieldErrors({});
    startTransition(async () => {
      const result = await startBulkSend({ client_id: clientId, template_id: template.id, selection, send_window: sendHours }).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (!result.ok) {
        setFieldErrors(("fieldErrors" in result && result.fieldErrors) || {});
        setError(result.error);
        return;
      }
      router.push(`/clients/${clientId}/documents/bulk/${result.data.id}`);
    });
  }

  return (
    <form method="post" noValidate onSubmit={(event) => event.preventDefault()} className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <section aria-labelledby="bulk-template" className="card flex min-w-0 flex-col gap-3 p-5">
          <h2 id="bulk-template" className="section-title">Template</h2>
          <div className="max-w-md">
            <SelectField id="bulk-template-id" label="Which template" value={templateId} error={fieldErrors.template_id} onChange={(event) => setTemplateId(event.target.value)}>
              <option value="" disabled>
                Choose a template
              </option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </SelectField>
          </div>
          {template && <p className="meta [overflow-wrap:anywhere]">{template.signers}</p>}
        </section>

        <section aria-labelledby="bulk-who" className="card flex min-w-0 flex-col gap-4 p-5">
          <h2 id="bulk-who" className="section-title">Who gets it</h2>
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Choose contacts by</legend>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {(
                [
                  ["pick", "Picking them"],
                  ["list", "A saved list"],
                  ["match", "Everyone who matches"],
                ] as const
              ).map(([value, words]) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-4 text-sm has-checked:border-primary has-checked:ring-1 has-checked:ring-primary">
                  <input type="radio" name="bulk-mode" value={value} className="size-4" checked={mode === value} onChange={() => setMode(value)} />
                  {words}
                </label>
              ))}
            </div>
          </fieldset>

          {mode === "pick" && (
            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 basis-56">
                  <TextField
                    id="bulk-search"
                    label="Find contacts"
                    type="search"
                    autoComplete="off"
                    placeholder="Name, email or phone"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void search();
                      }
                    }}
                  />
                </div>
                <Button type="button" variant="secondary" disabled={searching} onClick={() => void search()}>
                  Search
                </Button>
              </div>
              <p aria-live="polite" className="meta min-h-5">
                {searchNote}
              </p>
              {found && found.length > 0 && (
                <fieldset className="min-w-0">
                  <legend className="sr-only">Contacts found</legend>
                  <ul className="flex flex-col rounded-md border">
                    {found.map((contact) => (
                      <li key={contact.id} className="border-b last:border-b-0">
                        <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
                          <input type="checkbox" className="size-4 shrink-0" checked={picked.has(contact.id)} onChange={(event) => toggle(contact, event.target.checked)} />
                          <span className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
                            <span className="font-medium">{contact.name}</span>
                            <span className="meta">{contact.email ?? "No email address"}</span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </fieldset>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm">{`${many(picked.size, "contact", "contacts")} picked. At most 500 in one send.`}</p>
                {picked.size > 0 && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setPicked(new Map())}>
                    Clear the picked contacts
                  </Button>
                )}
              </div>
              <FormError id="bulk-ids-error" message={fieldErrors["selection.ids"] ?? null} />
            </div>
          )}

          {mode === "list" && (
            <div className="max-w-md">
              <SelectField id="bulk-list" label="Saved list" value={listId} onChange={(event) => setListId(event.target.value)}>
                <option value="" disabled>
                  {lists.length ? "Choose a saved list" : "No saved lists yet"}
                </option>
                {lists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                  </option>
                ))}
              </SelectField>
            </div>
          )}

          {mode === "match" && <FilterRows id="bulk-filter" legend="Contacts who…" filter={filter} onChange={setFilter} fields={fields} />}
        </section>

        <section aria-labelledby="bulk-hours" className="card flex min-w-0 flex-col gap-3 p-5">
          <h2 id="bulk-hours" className="section-title">When emails go out</h2>
          <label className="flex min-h-6 items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-4" checked={hours} onChange={(event) => setHours(event.target.checked)} />
            Only on these days and hours
          </label>
          {hours && (
            <fieldset className="flex min-w-0 flex-col gap-3">
              <legend className="sr-only">Sending days and hours</legend>
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                {WEEK.map((day) => (
                  <label key={day} className="flex min-h-6 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={days.includes(day)}
                      onChange={(event) => setDays(event.target.checked ? [...days, day] : days.filter((d) => d !== day))}
                    />
                    {WEEKDAYS[day]}
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap gap-4">
                <TextField id="bulk-start" label="Start time" type="time" value={start} onChange={(event) => setStart(event.target.value)} />
                <TextField id="bulk-end" label="End time" type="time" value={end} error={windowError} onChange={(event) => setEnd(event.target.value)} />
              </div>
            </fieldset>
          )}
          <p className="meta">
            {hours ? "In each contact's own time zone (the business's when theirs is not known). " : "Emails go out as soon as they can. "}
            Closed days, Do not disturb, opt-outs and addresses that bounced always apply.
          </p>
        </section>
      </div>

      <aside aria-labelledby="bulk-check" className="card flex min-w-0 flex-col gap-4 p-5 lg:sticky lg:top-20">
        <h2 id="bulk-check" className="section-title">Check, then send</h2>
        {!template || !selection ? (
          <p className="meta">Choose a template and who gets it to see who it reaches.</p>
        ) : preview ? (
          <>
            <dl aria-live="polite" className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-4 border-b pb-2 text-base font-medium">
                <dt>Will get the document</dt>
                <dd className="tabular-nums">{formatCount(Math.max(ready, 0))}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Chosen</dt>
                <dd className="tabular-nums">{formatCount(preview.total)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>No email address, skipped</dt>
                <dd className="tabular-nums">{formatCount(preview.no_email)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Already have this one open, skipped</dt>
                <dd className="tabular-nums">{formatCount(preview.duplicates)}</dd>
              </div>
            </dl>
            {preview.skipped.length > 0 && (
              <details className="text-sm">
                <summary className="min-h-6 cursor-pointer font-medium">See who is skipped</summary>
                <ul className="mt-2 flex max-h-48 flex-col gap-1 overflow-y-auto">
                  {preview.skipped.map((s) => (
                    <li key={s.id} className="[overflow-wrap:anywhere]">{`${s.name}: ${s.reason === "NO_EMAIL" ? "no email address" : "already has this one open"}`}</li>
                  ))}
                </ul>
              </details>
            )}
            {tooMany && <p className="text-sm font-medium text-destructive">At most 500 contacts go in one send. Narrow the list.</p>}
          </>
        ) : (
          <p aria-live="polite" className="meta min-h-5">
            {checkNote || "Counting…"}
          </p>
        )}
        {canSend ? (
          <Button ref={sendRef} type="button" className="min-h-11" disabled={pending || !preview || ready < 1 || tooMany} onClick={send}>
            <Send aria-hidden="true" className="size-4" />
            {preview && ready > 0 ? `Send to ${many(ready, "contact", "contacts")}` : "Send"}
          </Button>
        ) : (
          <p className="text-sm">Only owners and admins send to many at once. You can send a template from a contact or a deal.</p>
        )}
        <FormError id="bulk-error" message={error} />
      </aside>
    </form>
  );
}
