import { SearchX, Users } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { ContactList } from "@/components/contact-list";
import { ContactTable } from "@/components/contact-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SelectField } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { FilterForm } from "@/components/filter-form";
import { humanize } from "@/lib/format";
import { searchContacts } from "@/lib/actions/contacts";
import { listSegmentContacts } from "@/lib/actions/segments";
import { type ContactListRow, type LeadsFilter, NO_OWNER, SOURCE_KEY, TAG_FILTER, toListRow } from "@/lib/contacts/search";
import { getClient, getUserId, param, parseId, row, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { positiveInt } from "@/lib/ids";
import { monthPeriod, monthWords, shownMonth } from "@/lib/results/month";
import { createServerSupabase } from "@/lib/supabase/server";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "Contacts" };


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
  // The owner filter (Task 86): "mine", "none" or a person's user id in the URL; "mine" is the signed-in member's own id here.
  const ownerParam = param(query.owner);
  // The team (owner names) and the saved segments need none of the filters: they start now (Task 99).
  const supabase = await createServerSupabase();
  // Task QF-2 (QA-1 C1): the Tag filter offers the tags the contacts carry too, so a tag added on a contact is found
  const sideReads = Promise.all([
    getClientTeam(clientId),
    supabase.from("segments").select("id, name").eq("client_id", clientId).order("name"),
    supabase.rpc("client_tags_in_use", { p_client_id: clientId }),
  ]);
  sideReads.catch(() => {}); // awaited below
  const owner = ownerParam === "mine" ? await getUserId() : ownerParam;
  // The leads of a month (engine Task 91, from the Results page): `leads` is the month, `source` a source's key (never its words) or
  // `nosource=1`. A segment carries its own filter, so the leads filter does not apply with one. Only that filter needs the client's time
  // zone: without it the list does not wait for the client (Task 99, fix round 1).
  const leadsParam = segmentId ? "" : param(query.leads);
  const timezone = leadsParam ? (await getClient(clientId)).timezone : null;
  const leadsMonth = timezone ? shownMonth(leadsParam, new Date(), timezone) : null;
  const sourceParam = param(query.source);
  const leads: LeadsFilter | null = leadsMonth && timezone
    ? (() => {
        const { start, end } = monthPeriod(leadsMonth, timezone);
        return { from: start, to: end, sourceKey: SOURCE_KEY.test(sourceParam) ? sourceParam : null, noSource: param(query.nosource) === "1" };
      })()
    : null;

  // A page of contacts: a segment's (it carries its own filter, so the tag is not applied), or the client's, by tag.
  async function loadContacts(): Promise<{ contacts: ContactListRow[]; hasMore: boolean; problem: string | null }> {
    if (segmentId) {
      const result = await listSegmentContacts(clientId, segmentId, page);
      if (!result.ok) return { contacts: [], hasMore: false, problem: result.error };
      return { contacts: result.data.contacts.map(toListRow), hasMore: result.data.hasMore, problem: null };
    }
    const result = await searchContacts(clientId, "", tag, page, owner, leads);
    if (!result.ok) return { contacts: [], hasMore: false, problem: result.error };
    return { ...result.data, problem: null };
  }

  const [client, [team, segmentRows, inUse], { contacts, hasMore, problem }] = await Promise.all([getClient(clientId), sideReads, loadContacts()]);
  const segments = rows(segmentRows, "load the segments");
  const tagsInUse = row(inUse, "load the tags in use") ?? [];
  const owners = Object.fromEntries(team.map((m) => [m.userId, m.email]));
  const filtered = Boolean(tag || segmentId || ownerParam || leads);
  const tagChoices = [...new Set([...client.tag_options, ...tagsInUse, ...(tag ? [tag] : [])])];
  const pageLink = (to: number) => {
    const next = new URLSearchParams();
    if (segmentId) next.set("segment", String(segmentId));
    else {
      if (tag) next.set("tag", tag);
      if (ownerParam) next.set("owner", ownerParam);
      if (leadsMonth) next.set("leads", leadsMonth);
      if (leads?.sourceKey) next.set("source", leads.sourceKey);
      if (leads?.noSource) next.set("nosource", "1");
    }
    next.set("page", String(to + 1));
    return `${base}?${next}`;
  };

  // Tag and segment are not personal data, so they live in the URL: the filtered list can be bookmarked and paged. They apply as they are
  // chosen (Task 98-2a, S6). A tag shows as words ("Do not contact"); its stored key is the value.
  // 98-2 review I-2: what the filters found, in words, in a status line the server fills. The page is read again, not drawn anew, when a
  // filter changes, so a screen reader hears the new text. Empty while nothing is filtered.
  const applied = segmentId
    ? [`segment ${segments.find((s) => s.id === segmentId)?.name ?? "chosen"}`]
    : [
        ...(tag ? [`tag ${humanize(tag)}`] : []),
        ...(ownerParam ? [ownerParam === "mine" ? "owner you" : ownerParam === NO_OWNER ? "no owner" : `owner ${owners[ownerParam] ?? "someone no longer on this client"}`] : []),
      ];
  const shownCount = `${hasMore ? "More than " : ""}${page * 50 + contacts.length}`;
  const result =
    applied.length === 0 || problem
      ? ""
      : contacts.length === 0 && page === 0
        ? "No contacts match these filters."
        : `${shownCount} ${shownCount === "1" ? "contact matches" : "contacts match"}: ${applied.join(", ")}.`;
  const filterForm = (
    <FilterForm label="Filter contacts" action={base} filtered={Boolean(tag || segmentId || ownerParam)} result={result} quiet={contacts.length === 0}>
      {leadsMonth && <input type="hidden" name="leads" value={leadsMonth} />}
      {leads?.sourceKey && <input type="hidden" name="source" value={leads.sourceKey} />}
      {leads?.noSource && <input type="hidden" name="nosource" value="1" />}
      <SelectField label="Tag" id="tag" defaultValue={tag}>
        <option value="">Any tag</option>
        {tagChoices.map((t) => (
          <option key={t} value={t}>{humanize(t)}</option>
        ))}
      </SelectField>
      <SelectField label="Owner" id="owner" defaultValue={ownerParam}>
        <option value="">Anyone</option>
        <option value="mine">Mine</option>
        <option value={NO_OWNER}>No owner</option>
        {/* a link that names someone who has since left the client still says whose contacts these are */}
        {ownerParam && ownerParam !== "mine" && ownerParam !== NO_OWNER && !Object.hasOwn(owners, ownerParam) && (
          <option value={ownerParam}>Someone no longer on this client</option>
        )}
        {team.map((m) => (
          <option key={m.userId} value={m.userId}>{m.email}</option>
        ))}
      </SelectField>
      <SelectField label="Segment" id="segment" defaultValue={segmentId ? String(segmentId) : ""}>
        <option value="">All contacts</option>
        {segments.map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
      </SelectField>
    </FilterForm>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Contacts"
        back={leadsMonth ? { href: `/clients/${clientId}/results?month=${leadsMonth}`, label: "Results" } : undefined}
        intro={INTROS.contacts}
        actions={
          <>
            <Link href={`${base}/import`} className={buttonVariants({ variant: "outline" })}>
              Import CSV
            </Link>
            <Link href={`${base}/new`} className={buttonVariants()}>
              Add contact
            </Link>
          </>
        }
      />

      {leadsMonth && leads && (
        <p className="text-sm">
          Leads that came in during {monthWords(leadsMonth)}
          {leads.noSource ? " with no source" : leads.sourceKey ? (contacts[0]?.source?.trim() ? ` from ${contacts[0].source.trim()}` : " from one source") : ""}.{" "}
          <AppLink href={base}>Show all contacts</AppLink>
        </p>
      )}
      {segmentId && (tag || ownerParam) && <p role="status" className="text-sm">The tag and owner do not apply while a segment is chosen.</p>}
      {problem && <p role="alert" className="text-destructive">{problem}</p>}

      <ContactList clientId={clientId} tag={segmentId ? "" : tag} owner={segmentId ? "" : owner} leads={leads} owners={owners} canSearch={!segmentId} focusSearch={param(query.search) === "1"} filters={filterForm}>
        {contacts.length === 0 ? (
          problem ? null : leadsMonth ? (
            // M-5: the leads of a month (and a source) found none
            <EmptyState icon={SearchX} title="No leads here">
              No leads came in that month{leads?.noSource ? " with no source" : leads?.sourceKey ? " from this source" : ""}. <AppLink href={`/clients/${clientId}/results?month=${leadsMonth}`}>Back to Results</AppLink>
            </EmptyState>
          ) : filtered ? (
            <EmptyState icon={SearchX} title="No contacts match these filters">Change the tag, owner or segment, or clear the filters.</EmptyState>
          ) : (
            <EmptyState icon={Users} title="No contacts yet">Add one or import a CSV file.</EmptyState>
          )
        ) : (
          <ContactTable base={base} contacts={contacts} owners={owners} />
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
