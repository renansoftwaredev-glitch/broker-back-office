"use server";

import { z } from "zod";
import { type ContactListRow, type LeadsFilter, NO_OWNER, SOURCE_KEY, TAG_FILTER, toListRow } from "@/lib/contacts/search";
import {
  attempt, begin, changes, checkReferences, customInput, dbFailure, email, fail, idOnly, optionalDay, optionalText, phone, recordId, tagList, teamMember, writtenId,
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
  // Task 34a (ghl-gaps #11): the address used on invoices, the date of birth and the website
  address_street: optionalText(200),
  address_city: optionalText(100),
  address_state: optionalText(50),
  address_zip: optionalText(20),
  date_of_birth: optionalDay.refine((day) => day === null || day >= "1900-01-01", "Use a date from 1900 on").nullish(),
  website: z
    .string()
    .trim()
    .transform((value) => (value && !/^https?:\/\//i.test(value) ? `https://${value}` : value) || null)
    .refine((value) => value === null || (value.length <= 2048 && /^https?:\/\/[^\s]+\.[^\s]+$/i.test(value)), "Enter a website like example.com")
    .nullish(),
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

// A hard delete (spec section 5): tasks, activities and consents go with it, and its opportunities are unlinked. Its stored vault values
// go too, so the database asks for the vault power (CR007, ruling FR21); a value under legal hold stops it (55000, CODE_MESSAGES).
export async function deleteContact(id: number): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, { id });
    const { data: rows, error } = await supabase.from("contacts").delete().eq("id", data.id).select("id");
    if (error?.code === "CR007") throw fail("Only owners, admins and staff with vault access can delete a contact with stored identity values.");
    return writtenId(rows, error, "delete the contact", "Contact not found.");
  });
}

const PAGE_SIZE = 50;
const searchSchema = z.object({
  clientId: recordId(),
  q: z.string().max(200, "Use 200 characters or fewer"),
  tag: z.string().refine((tag) => tag === "" || TAG_FILTER.test(tag), "Tag not valid"),
  page: z.int().min(0),
  owner: z.union([z.literal(""), z.literal(NO_OWNER), z.guid({ error: "Choose an owner from the list" })]),
  leads: z
    .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }), sourceKey: z.string().regex(SOURCE_KEY).nullable(), noSource: z.boolean() })
    .nullable(),
});

// One page (50 contacts, `page` counts from 0) of a client's contacts in id order: those matching the search text
// (name, "first last", email or phone; blank matches all) that carry the tag (blank = any tag) and have the owner (blank = anyone's,
// NO_OWNER = none, else that person's user id; Task 86). The search runs in the
// database function search_contacts, called with rpc, which is a POST: the search text travels in the request body and
// never in a URL, so it stays out of the API logs (ruling 48).
export async function searchContacts(
  clientId: number,
  q: string,
  tag: string,
  page: number,
  owner = "",
  leads: LeadsFilter | null = null, // engine Task 91: the leads of a month (and one source), from the Results page
): Promise<ActionResult<{ contacts: ContactListRow[]; hasMore: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(searchSchema, { clientId, q, tag, page, owner, leads });
    // The function returns one row more than the page: it tells whether another page follows.
    const { data: rows, error } = await supabase.rpc("search_contacts", {
      p_client_id: data.clientId,
      p_q: data.q,
      p_tag: data.tag,
      p_page: data.page,
      p_owner: data.owner === "" || data.owner === NO_OWNER ? undefined : data.owner,
      p_no_owner: data.owner === NO_OWNER,
      ...(data.leads && {
        p_leads_from: data.leads.from,
        p_leads_to: data.leads.to,
        ...(data.leads.sourceKey && { p_source_key: data.leads.sourceKey }),
        p_no_source: data.leads.noSource,
      }),
    });
    // Code only: an error message can echo the arguments, which hold the search text, and that must not reach the log.
    if (error) throw dbFailure({ code: error.code }, "search the contacts");
    const found = rows ?? [];
    return { ok: true, data: { contacts: found.slice(0, PAGE_SIZE).map(toListRow), hasMore: found.length > PAGE_SIZE } };
  });
}
