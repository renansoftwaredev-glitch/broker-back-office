"use client";

import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { TextField } from "@/components/text-field";
import { searchContacts } from "@/lib/actions/contacts";
import type { ContactListRow } from "@/lib/contacts/search";

const SHOWN = 8;

/** The contact chosen: one of the client's (`id`), none, or a new one typed in the picker's own fields. */
export type PickedContact = { kind: "contact"; row: ContactListRow } | { kind: "none" } | { kind: "new" };

// Choose a contact inside a dialog (Task 98-2d New deal, 98-2e New invoice): a search box that searches as you type (the same POST search
// as Contacts: the words never go into an address, R48), then the first matches as radio buttons. `none` adds "No contact" (a deal may
// have none); `create` adds "A new contact", whose name, phone and email fields are named nc-* so the surrounding form reads them.
// `made`: the new contact was saved but the deal was not; the picker then says so and keeps that contact, with nothing left to change.
export function ContactPicker({ clientId, none = false, create = false, made = null, error, onPick }: {
  clientId: number;
  none?: boolean;
  create?: boolean;
  made?: string | null;
  error?: string | null;
  onPick: (picked: PickedContact | null) => void;
}) {
  const [found, setFound] = useState<ContactListRow[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string>(none ? "none" : "");
  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // only the newest answer is shown, so a slow earlier search never replaces it
  function load(q: string) {
    const ticket = ++latest.current;
    searchContacts(clientId, q, "", 0).then(
      (result) => {
        if (ticket !== latest.current) return;
        if (result.ok) {
          setFound(result.data.contacts.slice(0, SHOWN));
          setProblem(null);
        } else setProblem(result.error);
      },
      () => {
        if (ticket === latest.current) setProblem("Could not reach the server. Check your connection and try again.");
      },
    );
  }
  // the first list once, when the picker opens
  useEffect(() => {
    load("");
    return () => clearTimeout(timer.current);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (value: string) => {
    setChosen(value);
    if (value === "none") onPick({ kind: "none" });
    else if (value === "new") onPick({ kind: "new" });
    else {
      const row = found?.find((c) => String(c.id) === value);
      onPick(row ? { kind: "contact", row } : null);
    }
  };
  const radio = (value: string, label: string, sub?: string | null) => (
    <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-accent has-checked:bg-brand-soft">
      <input type="radio" name="picker-contact" value={value} checked={chosen === value} onChange={() => choose(value)} className="size-4 shrink-0 accent-[var(--primary)]" />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium [overflow-wrap:anywhere]">{label}</span>
        {sub && <span className="meta [overflow-wrap:anywhere]">{sub}</span>}
      </span>
    </label>
  );

  if (made)
    return (
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">Contact</p>
        <p role="status" className="rounded-md bg-brand-soft px-3 py-2 text-sm">Saved {made} as a new contact. This deal will use them.</p>
      </div>
    );
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={error ? "picker-error" : undefined}>
      <legend className="mb-1.5 text-sm font-medium">Contact</legend>
      <TextField
        label="Find a contact"
        id="picker-q"
        name="picker-q"
        type="search"
        placeholder="Name, email or phone"
        autoComplete="off"
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") event.preventDefault(); // Enter searches; it never sends the dialog's form
        }}
        onChange={(event) => {
          clearTimeout(timer.current);
          const q = event.target.value.trim();
          timer.current = setTimeout(() => load(q), 300);
        }}
      />
      <p role="status" className="meta">
        {found === null ? "Loading contacts…" : found.length === 0 ? "No contact matches." : `${found.length === SHOWN ? `The first ${SHOWN}` : found.length} ${found.length === 1 ? "contact" : "contacts"} shown.`}
      </p>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      {/* "No contact" and "A new contact" first, always in view; the matches scroll under them (98-2 review M-2) */}
      {(none || create) && (
        <div className="flex flex-col gap-0.5">
          {none && radio("none", "No contact")}
          {create && radio("new", "A new contact")}
        </div>
      )}
      <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">{(found ?? []).map((c) => radio(String(c.id), c.name, [c.phone, c.email].filter(Boolean).join(" · ")))}</div>
      {create && chosen === "new" && (
        <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
          <TextField label="First name" id="nc-first_name" autoComplete="off" />
          <TextField label="Last name" id="nc-last_name" autoComplete="off" />
          <TextField label="Phone" id="nc-phone" type="tel" autoComplete="off" />
          <TextField label="Email" id="nc-email" type="email" autoComplete="off" />
        </div>
      )}
      {error && <p id="picker-error" className="text-sm text-destructive">{error}</p>}
    </fieldset>
  );
}
