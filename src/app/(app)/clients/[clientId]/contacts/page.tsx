import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { buttonVariants } from "@/components/ui/button";
import { listSegmentContacts } from "@/lib/actions/segments";
import { contactSearchFilter } from "@/lib/contacts/search";
import { getClient, parseId, rows } from "@/lib/data/load";
import { contactName, formatPhone } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Contacts" };

const PAGE_SIZE = 50;
const selectClass = "h-9 rounded-lg border border-input bg-background px-3 text-sm";
const param = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const positiveInt = (text: string) => (/^[1-9]\d{0,9}$/.test(text) ? Number(text) : null);

type ContactRow = { id: number; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; source: string | null; tags: string[] };

export default async function ContactsPage({ params, searchParams }: PageProps<"/clients/[clientId]/contacts">) {
  const clientId = parseId((await params).clientId);
  const query = await searchParams;
  const q = param(query.q).trim();
  const tagParam = param(query.tag);
  const tag = /^[^,{}"\\]{1,50}$/.test(tagParam) ? tagParam : ""; // no characters that change the meaning of a Postgres array literal
  const segmentId = positiveInt(param(query.segment));
  const page = (positiveInt(param(query.page)) ?? 1) - 1; // the URL counts pages from 1
  const base = `/clients/${clientId}/contacts`;

  const supabase = await createServerSupabase();

  // A page of contacts: a segment's, or the ones matching the search text and tag.
  async function loadContacts(): Promise<{ contacts: ContactRow[]; hasMore: boolean; problem: string | null }> {
    if (segmentId) {
      // A segment carries its own filter, so the search text and tag are not applied to it.
      const result = await listSegmentContacts(clientId, segmentId, page);
      return result.ok ? { ...result.data, problem: null } : { contacts: [], hasMore: false, problem: result.error };
    }
    let list = supabase.from("contacts").select("id, first_name, last_name, email, phone, source, tags").eq("client_id", clientId);
    const search = contactSearchFilter(q);
    if (search) list = list.or(search);
    if (tag) list = list.contains("tags", [tag]);
    // One row more than the page tells whether another page follows.
    const found = rows(await list.order("id").range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), "load the contacts");
    return { contacts: found.slice(0, PAGE_SIZE), hasMore: found.length > PAGE_SIZE, problem: null };
  }

  const [client, segmentRows, { contacts, hasMore, problem }] = await Promise.all([
    getClient(clientId),
    supabase.from("segments").select("id, name").eq("client_id", clientId).order("name"),
    loadContacts(),
  ]);
  const segments = rows(segmentRows, "load the segments");

  const filtered = Boolean(q || tag || segmentId);
  const pageLink = (to: number) => {
    const next = new URLSearchParams();
    if (segmentId) next.set("segment", String(segmentId));
    else {
      if (q) next.set("q", q);
      if (tag) next.set("tag", tag);
    }
    next.set("page", String(to + 1));
    return `${base}?${next}`;
  };
  const tagChoices = [...new Set([...client.tag_options, ...(tag ? [tag] : [])])];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Contacts</h1>
        <div className="flex gap-2">
          <Link href={`${base}/new`} className={buttonVariants()}>
            Add contact
          </Link>
          <Link href={`${base}/import`} className={buttonVariants({ variant: "outline" })}>
            Import CSV
          </Link>
        </div>
      </div>

      <form role="search" aria-label="Filter contacts" action={base} method="get" className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="q" className="text-sm font-medium">Search</label>
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Name, email or phone" className={`${selectClass} w-64`} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="tag" className="text-sm font-medium">Tag</label>
          <select id="tag" name="tag" defaultValue={tag} className={selectClass}>
            <option value="">Any tag</option>
            {tagChoices.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="segment" className="text-sm font-medium">Segment</label>
          <select id="segment" name="segment" defaultValue={segmentId ? String(segmentId) : ""} className={selectClass}>
            <option value="">All contacts</option>
            {segments.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
        <button type="submit" className={buttonVariants({ variant: "secondary" })}>Apply</button>
        {filtered && <AppLink href={base} className="self-center text-sm">Clear filters</AppLink>}
      </form>
      {segmentId && (q || tag) && <p role="status" className="text-sm">Search and tag do not apply while a segment is chosen.</p>}
      {problem && <p role="alert" className="text-destructive">{problem}</p>}

      {contacts.length === 0 ? (
        problem ? null : <p>{filtered ? "No contacts match these filters." : "No contacts yet. Add one or import a CSV file."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Contacts</caption>
            <thead>
              <tr>
                {["Name", "Email", "Phone", "Source", "Tags"].map((heading) => (
                  <th key={heading} scope="col" className="border-b px-2 py-2 text-left font-medium">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {contacts.map((c) => (
                <tr key={c.id}>
                  <th scope="row" className="border-b px-2 py-2 text-left font-normal">
                    <AppLink href={`${base}/${c.id}`}>{contactName(c)}</AppLink>
                  </th>
                  <td className="border-b px-2 py-2">{c.email}</td>
                  <td className="border-b px-2 py-2">{formatPhone(c.phone)}</td>
                  <td className="border-b px-2 py-2">{c.source}</td>
                  <td className="border-b px-2 py-2">{c.tags.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(page > 0 || hasMore) && (
        <nav aria-label="Pages" className="flex items-center gap-4 text-sm">
          {page > 0 && <AppLink href={pageLink(page - 1)} rel="prev">Previous page</AppLink>}
          <span>Page {page + 1}</span>
          {hasMore && <AppLink href={pageLink(page + 1)} rel="next">Next page</AppLink>}
        </nav>
      )}
    </div>
  );
}
