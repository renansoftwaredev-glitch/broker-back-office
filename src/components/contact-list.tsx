"use client";

import { type FormEvent, type ReactNode, useState } from "react";
import { ContactTable } from "@/components/contact-table";
import { FormError, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { searchContacts } from "@/lib/actions/contacts";
import type { ContactListRow } from "@/lib/contacts/search";

type Shown = { q: string; page: number; contacts: ContactListRow[]; hasMore: boolean };

// The search box and its results. The search text goes to a server action and never into the address bar, so it
// stays out of request logs and browser history. With no search active, `children` (the page's own list) show.
export function ContactList({
  clientId,
  tag,
  canSearch,
  focusSearch = false,
  children,
}: {
  clientId: number;
  tag: string;
  canSearch: boolean;
  focusSearch?: boolean; // the search field takes focus when the page opens
  children: ReactNode;
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [shown, setShown] = useState<Shown | null>(null);

  async function run(q: string, page: number) {
    const data = await submit(() => searchContacts(clientId, q, tag, page));
    if (data) setShown({ q, page, ...data });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    if (q) void run(q, 0);
    else setShown(null); // an empty search shows the list again
  }

  const base = `/clients/${clientId}/contacts`;
  return (
    <div className="flex flex-col gap-4">
      {canSearch ? (
        <form ref={formRef} role="search" aria-label="Search contacts" method="post" onSubmit={onSubmit} noValidate className="flex flex-wrap items-end gap-3">
          <div className="w-72 max-w-full">
            <TextField label="Search" id="q" type="search" placeholder="Name, email or phone" autoComplete="off" autoFocus={focusSearch} error={fieldErrors.q} />
          </div>
          <Button type="submit" variant="secondary" disabled={busy}>Search</Button>
          {shown && (
            <Button type="button" variant="ghost" onClick={() => setShown(null)}>
              Clear search
            </Button>
          )}
        </form>
      ) : (
        <p className="text-sm">To search, choose All contacts under Segment and apply.</p>
      )}
      <FormError id="search-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="text-sm">
        {shown && (shown.contacts.length === 0 ? "No contacts match your search." : `${shown.contacts.length} ${shown.contacts.length === 1 ? "contact" : "contacts"} on page ${shown.page + 1}.`)}
      </p>

      {shown === null ? (
        children
      ) : (
        <>
          {shown.contacts.length > 0 && <ContactTable base={base} contacts={shown.contacts} />}
          {(shown.page > 0 || shown.hasMore) && (
            <div className="flex items-center gap-3 text-sm">
              {shown.page > 0 && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => run(shown.q, shown.page - 1)}>
                  Previous page
                </Button>
              )}
              {shown.hasMore && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => run(shown.q, shown.page + 1)}>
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
