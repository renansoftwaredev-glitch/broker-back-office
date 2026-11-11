"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { ContactTable } from "@/components/contact-table";
import { FormError, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { searchContacts } from "@/lib/actions/contacts";
import type { ContactListRow, LeadsFilter } from "@/lib/contacts/search";

// `after`: the cursor of each page shown before this one (Task QF-4, QA-2 SC4: pages by keyset, after the last row of the page before)
type Shown = { q: string; after: number[]; contacts: ContactListRow[]; hasMore: boolean };

// The empty state is a card of its own; inside this card it sheds its border and shadow.
const flat = "[&>[data-slot=empty-state]]:rounded-none [&>[data-slot=empty-state]]:border-0 [&>[data-slot=empty-state]]:shadow-none [&>[data-slot=empty-state]]:inset-shadow-none";

// One card: a toolbar (the search box, which searches as you type, then `filters`), then the results. The search text goes to a server action and never into the
// address bar, so it stays out of request logs and browser history. With no search active, `children` (the page's own list) show.
// The card clips its corners instead of scrolling, so the table's header can stick to the top of the window; below 1024 px, where the
// columns can outgrow the card, it scrolls sideways instead.
export function ContactList({
  clientId,
  tag,
  owner = "",
  leads = null,
  owners,
  canSearch,
  focusSearch = false,
  filters,
  children,
}: {
  clientId: number;
  tag: string;
  owner?: string; // the owner filter the search applies too: blank, NO_OWNER or a user id (Task 86)
  leads?: LeadsFilter | null; // the leads filter the search applies too (engine Task 91)
  owners: Record<string, string>; // each owner's email by user id, for the Owner column
  canSearch: boolean;
  focusSearch?: boolean; // the search field takes focus when the page opens
  filters?: ReactNode; // the page's filter form, shown after the search form in the toolbar
  children: ReactNode;
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [shown, setShown] = useState<Shown | null>(null);
  // Task 98-2a (S6): the search runs as you type, after a short pause; only the newest answer is shown, so a slow earlier one never
  // replaces it. Enter runs it at once.
  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function run(q: string, after: number[]) {
    const ticket = ++latest.current;
    const cursor = after.at(-1);
    const data = await submit(() => searchContacts(clientId, q, tag, cursor ? { after: cursor } : null, owner, leads));
    if (data && ticket === latest.current) setShown({ q, after, contacts: data.contacts, hasMore: data.hasMore });
  }

  function search(text: string, wait: number) {
    clearTimeout(timer.current);
    const q = text.trim();
    if (!q) {
      latest.current++; // an answer still on its way is dropped
      setShown(null); // an empty search shows the list again
      return;
    }
    timer.current = setTimeout(() => void run(q, []), wait);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    search(String(new FormData(event.currentTarget).get("q") ?? ""), 0);
  }

  const base = `/clients/${clientId}/contacts`;
  return (
    <div className="card flex flex-col overflow-clip max-lg:overflow-x-auto">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-b p-4">
        {canSearch ? (
          <form ref={formRef} role="search" aria-label="Search contacts" method="post" onSubmit={onSubmit} noValidate className="flex flex-wrap items-end gap-3">
            <div className="w-72 max-w-full">
              <TextField
                label="Search"
                id="q"
                type="search"
                placeholder="Name, email or phone"
                autoComplete="off"
                autoFocus={focusSearch}
                error={fieldErrors.q}
                onChange={(event) => search(event.target.value, 300)}
              />
            </div>
          </form>
        ) : (
          <p className="text-sm">To search, choose All contacts under Segment.</p>
        )}
        {filters}
      </div>
      <div className="px-4 empty:hidden">
        <FormError id="search-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      </div>
      <p role="status" className="meta px-4 not-empty:py-3">
        {shown && (shown.contacts.length === 0 ? "No contacts match your search." : `${shown.contacts.length} ${shown.contacts.length === 1 ? "contact" : "contacts"} on page ${shown.after.length + 1}.`)}
      </p>

      {shown === null ? (
        <div className={`flex flex-col ${flat}`}>{children}</div>
      ) : (
        <>
          {shown.contacts.length > 0 && <ContactTable base={base} contacts={shown.contacts} owners={owners} />}
          {(shown.after.length > 0 || shown.hasMore) && (
            <div className="flex items-center gap-3 border-t px-4 py-3 text-sm">
              {shown.after.length > 0 && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => run(shown.q, shown.after.slice(0, -1))}>
                  Previous page
                </Button>
              )}
              {shown.hasMore && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => run(shown.q, [...shown.after, shown.contacts.at(-1)!.id])}>
                  Next page
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
