import type { Tables } from "@/lib/database.types";
import { contactName, formatPhone } from "@/lib/contacts/phone";

// A tag filter is one tag with no characters that change the meaning of a Postgres array literal.
export const TAG_FILTER = /^[^,{}"\\]{1,50}$/;

// A contact as the list shows it: display-ready, so the browser needs no phone library to render search results.
// ownerId: the owner's user id (Task 86), named from the client's team by the table.
export type ContactListRow = { id: number; name: string; email: string | null; phone: string; source: string | null; tags: string[]; ownerId: string | null };

// The owner filter of the contacts list (Task 86): blank is anyone's, "none" no owner, else one person's user id.
export const NO_OWNER = "none";

export const toListRow = (c: Pick<Tables<"contacts">, "id" | "first_name" | "last_name" | "email" | "phone" | "source" | "tags" | "owner_user_id">): ContactListRow => ({
  id: c.id,
  name: contactName(c),
  email: c.email,
  phone: formatPhone(c.phone),
  source: c.source,
  tags: c.tags,
  ownerId: c.owner_user_id ?? null,
});
