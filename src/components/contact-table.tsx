import { AppLink } from "@/components/app-link";
import type { ContactListRow } from "@/lib/contacts/search";

// The contacts table, for the page's own list and for search results alike. `base` is /clients/<id>/contacts.
export function ContactTable({ base, contacts }: { base: string; contacts: ContactListRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <caption className="sr-only">Contacts</caption>
        <thead>
          <tr>
            {["Name", "Email", "Phone", "Source", "Tags"].map((heading) => (
              <th key={heading} scope="col">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {contacts.map((c) => (
            <tr key={c.id}>
              <th scope="row">
                <AppLink href={`${base}/${c.id}`}>{c.name}</AppLink>
              </th>
              <td>{c.email}</td>
              <td>{c.phone}</td>
              <td>{c.source}</td>
              <td>{c.tags.join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
