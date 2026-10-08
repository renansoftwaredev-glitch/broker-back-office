import { AppLink } from "@/components/app-link";
import type { ContactListRow } from "@/lib/contacts/search";

// The contacts table, for the page's own list and for search results alike. `base` is /clients/<id>/contacts.
// It sits straight in ContactList's card (no wrapper of its own), so its header can stick to the top of the window. The card clips
// from 1024 px up, so free text (name, email, source, tags) may break anywhere: no column is ever pushed out of the card.
const WRAP = "[overflow-wrap:anywhere]";
export function ContactTable({ base, contacts }: { base: string; contacts: ContactListRow[] }) {
  return (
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
            <th scope="row" className={WRAP}>
              <AppLink href={`${base}/${c.id}`} className="font-medium">{c.name}</AppLink>
            </th>
            <td className={WRAP}>{c.email}</td>
            <td className="tabular-nums">{c.phone}</td>
            <td className={WRAP}>{c.source}</td>
            <td className={WRAP}>{c.tags.join(", ")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
