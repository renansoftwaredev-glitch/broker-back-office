import { AppLink } from "@/components/app-link";
import type { ContactListRow } from "@/lib/contacts/search";

// The contacts table, for the page's own list and for search results alike. `base` is /clients/<id>/contacts.
export function ContactTable({ base, contacts }: { base: string; contacts: ContactListRow[] }) {
  return (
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
                <AppLink href={`${base}/${c.id}`}>{c.name}</AppLink>
              </th>
              <td className="border-b px-2 py-2">{c.email}</td>
              <td className="border-b px-2 py-2">{c.phone}</td>
              <td className="border-b px-2 py-2">{c.source}</td>
              <td className="border-b px-2 py-2">{c.tags.join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
