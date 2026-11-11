import { RowLink } from "@/components/row-link";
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
// An address breaks only at its "@" (98-2 review I-1): the part before and the part from "@" are each kept whole (an inline block), and only
// a part wider than the whole column, which no real address is, breaks inside itself so the table never leaves its card.
const PART = "inline-block max-w-full [overflow-wrap:anywhere]";
function email(address: string | null) {
  if (!address) return null;
  const at = address.lastIndexOf("@");
  if (at <= 0) return <span data-slot="email-part" className={PART}>{address}</span>;
  return (
    <>
      <span data-slot="email-part" className={PART}>{address.slice(0, at)}</span>
      <wbr />
      <span data-slot="email-part" className={PART}>{address.slice(at)}</span>
    </>
  );
}

export function ContactTable({ base, contacts, owners }: { base: string; contacts: ContactListRow[]; owners: Record<string, string> }) {
  const owner = (c: ContactListRow) => {
    if (!c.ownerId) return <span data-slot="no-owner" className="meta whitespace-nowrap max-md:sr-only">No owner</span>; // on a phone only an owner shows (the row stays short)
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
          className: `${WRAP} xl:min-w-44`,
          cell: (c) => (
            <RowLink href={`${base}/${c.id}`} className="row-link">
              {c.name}
            </RowLink>
          ),
        },
        // widths that keep an address up to about 32 characters on one line beside long tag lists (xl: the 1024 px card must still fit)
        { header: "Email", phone: "hide", className: "md:min-w-56 xl:min-w-64", cell: (c) => email(c.email) },
        { header: "Phone", phone: "meta", className: "whitespace-nowrap tabular-nums max-md:!font-normal", cell: (c) => c.phone },
        { header: "Source", phone: "hide", className: `${WRAP} md:min-w-36`, cell: (c) => c.source },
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
