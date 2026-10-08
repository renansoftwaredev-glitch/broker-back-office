"use server";

import { z } from "zod";
import { type ContactListRow, contactSearchFilter, TAG_FILTER, toListRow } from "@/lib/contacts/search";
import {
  attempt, begin, changes, checkReferences, customInput, dbFailure, email, idOnly, optionalText, phone, recordId, tagList, teamMember, writtenId,
} from "./common";
import type { ActionResult } from "./result";

// Input fields mirror the contacts columns, so a field error is keyed by the name of the form field.
const fields = {
  location_id: recordId().nullish(),
  company_id: recordId().nullish(),
  first_name: optionalText(100),
  last_name: optionalText(100),
  email,
  phone, // normalized to E.164; invalid -> "Phone not valid"
  source: optionalText(100),
  owner_user_id: teamMember,
  tags: tagList(50).optional(),
  custom: customInput,
};
const createSchema = z.object({ client_id: recordId(), ...fields });
const updateSchema = z.object({ client_id: recordId(), id: recordId(), ...fields });

export async function createContact(input: z.input<typeof createSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(createSchema, input);
    // A contact with no custom input still has its required fields enforced.
    const custom = await checkReferences(supabase, userId, {
      clientId: data.client_id,
      object: "contact",
      custom: data.custom ?? {},
      people: { owner_user_id: data.owner_user_id },
    });
    const { data: rows, error } = await supabase.from("contacts").insert({ ...data, custom }).select("id");
    return writtenId(rows, error, "save the contact", "Contact not found.");
  });
}

// Sends only the fields given; null or "" clears one. `custom`, when given, is merged over the stored values
// (a key set to null is removed) and the merged result is validated, so required fields are enforced.
export async function updateContact(input: z.input<typeof updateSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(updateSchema, input);
    const { client_id, id, custom: customValues, ...rest } = data;
    const custom = await checkReferences(supabase, userId, {
      clientId: client_id,
      object: "contact",
      custom: customValues,
      people: { owner_user_id: rest.owner_user_id },
      updating: id,
    });
    const { data: rows, error } = await supabase
      .from("contacts")
      .update(changes({ ...rest, custom }))
      .eq("client_id", client_id)
      .eq("id", id)
      .select("id");
    return writtenId(rows, error, "save the contact", "Contact not found.");
  });
}

// A hard delete (spec section 5): tasks, activities and consents go with it, and its opportunities are unlinked.
export async function deleteContact(id: number): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, { id });
    const { data: rows, error } = await supabase.from("contacts").delete().eq("id", data.id).select("id");
    return writtenId(rows, error, "delete the contact", "Contact not found.");
  });
}

const PAGE_SIZE = 50;
const searchSchema = z.object({
  clientId: recordId(),
  q: z.string().max(200, "Use 200 characters or fewer"),
  tag: z.string().refine((tag) => tag === "" || TAG_FILTER.test(tag), "Tag not valid"),
  page: z.int().min(0),
});

// One page (50 contacts, `page` counts from 0) of a client's contacts in id order: those matching the search text
// (name, "first last", email or phone; blank matches all) that carry the tag (blank = any tag). The search text goes
// through contactSearchFilter, which quotes it so it cannot add conditions to the query.
export async function searchContacts(
  clientId: number,
  q: string,
  tag: string,
  page: number,
): Promise<ActionResult<{ contacts: ContactListRow[]; hasMore: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(searchSchema, { clientId, q, tag, page });
    let list = supabase.from("contacts").select("id, first_name, last_name, email, phone, source, tags").eq("client_id", data.clientId);
    const search = contactSearchFilter(data.q);
    if (search) list = list.or(search);
    if (data.tag) list = list.contains("tags", [data.tag]);
    const from = data.page * PAGE_SIZE;
    // One row more than the page: it tells whether another page follows.
    const { data: rows, error } = await list.order("id").range(from, from + PAGE_SIZE);
    // Code only: a PostgREST parse error echoes the filter, which holds the search text, and that must not reach the log.
    if (error) throw dbFailure({ code: error.code }, "search the contacts");
    const found = rows ?? [];
    return { ok: true, data: { contacts: found.slice(0, PAGE_SIZE).map(toListRow), hasMore: found.length > PAGE_SIZE } };
  });
}
