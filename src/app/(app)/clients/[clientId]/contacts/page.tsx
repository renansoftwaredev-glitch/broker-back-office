import { SearchX, Users } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { ContactList } from "@/components/contact-list";
import { ContactTable } from "@/components/contact-table";
import { EmptyState } from "@/components/empty-state";
import { SelectField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { searchContacts } from "@/lib/actions/contacts";
import { listSegmentContacts } from "@/lib/actions/segments";
import { type ContactListRow, TAG_FILTER, toListRow } from "@/lib/contacts/search";
import { getClient, parseId, rows } from "@/lib/data/load";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Contacts" };

const param = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

// Search text is deliberately not read from the URL: the search box sends it to a server action (see ContactList),
// so a name, email or phone never lands in an address, a request log or the browser history. `?search=1` (from the top bar's search
// entry) only asks for the field to take focus.
export default async function ContactsPage({ params, searchParams }: PageProps<"/clients/[clientId]/contacts">) {
  const clientId = parseId((await params).clientId);
  const query = await searchParams;
  const tag = TAG_FILTER.test(param(query.tag)) ? param(query.tag) : "";
  const segmentId = positiveInt(param(query.segment));
  const page = (positiveInt(param(query.page)) ?? 1) - 1; // the URL counts pages from 1
  const base = `/clients/${clientId}/contacts`;

  // A page of contacts: a segment's (it carries its own filter, so the tag is not applied), or the client's, by tag.
  async function loadContacts(): Promise<{ contacts: ContactListRow[]; hasMore: boolean; problem: string | null }> {
    if (segmentId) {
      const result = await listSegmentContacts(clientId, segmentId, page);
      if (!result.ok) return { contacts: [], hasMore: false, problem: result.error };
      return { contacts: result.data.contacts.map(toListRow), hasMore: result.data.hasMore, problem: null };
    }
    const result = await searchContacts(clientId, "", tag, page);
    if (!result.ok) return { contacts: [], hasMore: false, problem: result.error };
    return { ...result.data, problem: null };
  }

  const supabase = await createServerSupabase();
  const [client, segmentRows, { contacts, hasMore, problem }] = await Promise.all([
    getClient(clientId),
    supabase.from("segments").select("id, name").eq("client_id", clientId).order("name"),
    loadContacts(),
  ]);
  const segments = rows(segmentRows, "load the segments");
  const filtered = Boolean(tag || segmentId);
  const tagChoices = [...new Set([...client.tag_options, ...(tag ? [tag] : [])])];
  const pageLink = (to: number) => {
    const next = new URLSearchParams();
    if (segmentId) next.set("segment", String(segmentId));
    else if (tag) next.set("tag", tag);
    next.set("page", String(to + 1));
    return `${base}?${next}`;
  };

  // Tag and segment are not personal data, so they live in the URL: the filtered list can be bookmarked and paged.
  const filterForm = (
    <form aria-label="Filter contacts" action={base} method="get" className="flex flex-wrap items-end gap-3">
      <SelectField label="Tag" id="tag" defaultValue={tag}>
        <option value="">Any tag</option>
        {tagChoices.map((t) => (
          <option key={t} value={t}>{t}</option>
        ))}
      </SelectField>
      <SelectField label="Segment" id="segment" defaultValue={segmentId ? String(segmentId) : ""}>
        <option value="">All contacts</option>
        {segments.map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
      </SelectField>
      <Button type="submit" variant="secondary">Apply</Button>
      {filtered && <AppLink href={base} className="self-center text-sm">Clear filters</AppLink>}
    </form>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Contacts</h1>
        <div className="flex flex-wrap gap-2">
          <Link href={`${base}/new`} className={buttonVariants()}>
            Add contact
          </Link>
          <Link href={`${base}/import`} className={buttonVariants({ variant: "outline" })}>
            Import CSV
          </Link>
        </div>
      </div>

      {segmentId && tag && <p role="status" className="text-sm">The tag does not apply while a segment is chosen.</p>}
      {problem && <p role="alert" className="text-destructive">{problem}</p>}

      <ContactList clientId={clientId} tag={segmentId ? "" : tag} canSearch={!segmentId} focusSearch={param(query.search) === "1"} filters={filterForm}>
        {contacts.length === 0 ? (
          problem ? null : filtered ? (
            <EmptyState icon={SearchX} title="No contacts match these filters">Change the tag or segment, or clear the filters.</EmptyState>
          ) : (
            <EmptyState icon={Users} title="No contacts yet">Add one or import a CSV file.</EmptyState>
          )
        ) : (
          <ContactTable base={base} contacts={contacts} />
        )}
        {(page > 0 || hasMore) && (
          <nav aria-label="Pages" className="flex items-center gap-4 border-t px-4 py-3 text-sm">
            {page > 0 && <AppLink href={pageLink(page - 1)} rel="prev">Previous page</AppLink>}
            <span>Page {page + 1}</span>
            {hasMore && <AppLink href={pageLink(page + 1)} rel="next">Next page</AppLink>}
          </nav>
        )}
      </ContactList>
    </div>
  );
}
