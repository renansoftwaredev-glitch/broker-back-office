import Link from "next/link";
import { DataList } from "@/components/ui/data-list";
import { Chip } from "@/components/ui/chip";
import type { ContactListRow } from "@/lib/contacts/search";
import { humanize } from "@/lib/format";
import { ownerInitials } from "@/lib/pipelines/board";

// The contacts list, for the page's own list and for search results alike (Task 98-2a). `base` is /clients/<id>/contacts. `owners` names
// each owner (user id to email) from the client's team (Task 86); an owner not on it has left the client. A table on a wide screen; under
// 768 px each contact is one stacked row (name and owner, then phone and tags). The whole row opens the contact (the name is the link).
// It sits straight in ContactList's card (`bare`). Tags show as words ("do_not_contact" is "Do not contact", S7).
const WRAP = "[overflow-wrap:anywhere]";
export function ContactTable({ base, contacts, owners }: { base: string; contacts: ContactListRow[]; owners: Record<string, string> }) {
  const owner = (c: ContactListRow) => {
    if (!c.ownerId) return <span className="meta max-md:sr-only">No owner</span>; // on a phone only an owner shows (the row stays short)
    const email = owners[c.ownerId];
    // the initials, with the owner's email as their words for a screen reader and on hover
    return (
      <span title={email ?? "Someone no longer on this client"} className="inline-flex size-6 items-center justify-center rounded-full bg-secondary text-[0.6875rem] font-semibold">
        <span aria-hidden="true">{email ? ownerInitials(email) : "?"}</span>
        <span className="sr-only">{email ?? "Someone no longer on this client"}</span>
      </span>
    );
  };
  return (
    <DataList
      bare
      caption="Contacts"
      rows={contacts}
      rowKey={(c) => c.id}
      columns={[
        {
          header: "Name",
          phone: "title",
          className: WRAP,
          cell: (c) => (
            <Link href={`${base}/${c.id}`} className="row-link">
              {c.name}
            </Link>
          ),
        },
        { header: "Email", phone: "hide", className: `${WRAP} md:whitespace-nowrap`, cell: (c) => c.email },
        { header: "Phone", phone: "meta", className: "whitespace-nowrap tabular-nums max-md:!font-normal", cell: (c) => c.phone },
        { header: "Source", phone: "hide", className: WRAP, cell: (c) => c.source },
        {
          header: "Tags",
          phone: "meta",
          className: "max-md:!font-normal",
          cell: (c) =>
            c.tags.length > 0 && (
              <span className="flex flex-wrap gap-1">
                {c.tags.map((tag) => (
                  <Chip key={tag}>{humanize(tag)}</Chip>
                ))}
              </span>
            ),
        },
        { header: "Owner", phone: "aside", cell: owner },
      ]}
    />
  );
}
