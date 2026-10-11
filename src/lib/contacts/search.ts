import type { Tables } from "@/lib/database.types";
import { contactName, formatPhone } from "@/lib/contacts/phone";

// A tag filter is one tag with no characters that change the meaning of a Postgres array literal.
export const TAG_FILTER = /^[^,{}"\\]{1,50}$/;

// A contact as the list shows it: display-ready, so the browser needs no phone library to render search results.
export type ContactListRow = { id: number; name: string; email: string | null; phone: string; source: string | null; tags: string[] };

export const toListRow = (c: Pick<Tables<"contacts">, "id" | "first_name" | "last_name" | "email" | "phone" | "source" | "tags">): ContactListRow => ({
  id: c.id,
  name: contactName(c),
  email: c.email,
  phone: formatPhone(c.phone),
  source: c.source,
  tags: c.tags,
});
