"use server";

import { z } from "zod";
import { contactName } from "@/lib/contacts/phone";
import { type ContactCursor, type ContactListRow, type LeadsFilter, NO_OWNER, SOURCE_KEY, TAG_FILTER, toListRow } from "@/lib/contacts/search";
import { tagKeys } from "@/lib/contacts/tags";
import {
  attempt, begin, changes, checkReferences, clientTags, customInput, dbFailure, email, fail, idOnly, optionalDay, optionalText, phone, recordId, type Supabase, tagList,
  teamMember, writtenId,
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
// `anyway` (Task QF-2, QA-1 C2): saved although a contact of the client already has this email or phone.
const createSchema = z.object({ client_id: recordId(), ...fields, anyway: z.boolean().optional() });
const updateSchema = z.object({ client_id: recordId(), id: recordId(), ...fields });

const MATCH_COLUMNS = "id, first_name, last_name, email, phone";

// The client's first contact with this email (by its key, lower(email), as import_contacts matches) or, failing that, this phone.
async function sameContact(supabase: Supabase, clientId: number, email: string | null | undefined, phone: string | null | undefined) {
  for (const [column, value, words] of [["email_key", email?.toLowerCase(), "this email"], ["phone", phone, "this phone number"]] as const) {
    if (!value) continue;
    const { data: found, error } = await supabase.from("contacts").select(MATCH_COLUMNS).eq("client_id", clientId).eq(column, value).order("id").limit(1);
    if (error) throw dbFailure(error, "check for the same contact");
    if (found?.[0]) return { contact: found[0], words };
  }
  return null;
}

export async function createContact(input: z.input<typeof createSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data: parsed, supabase, userId } = await begin(createSchema, input);
    const { anyway, ...data } = parsed;
    // A contact with no custom input still has its required fields enforced.
    const custom = await checkReferences(supabase, userId, {
      clientId: data.client_id,
      object: "contact",
      custom: data.custom ?? {},
      people: { owner_user_id: data.owner_user_id },
    });
    // Task QF-2 (QA-1 C2): a second record would split the timeline, the deals and the consent, so the form asks first
    const same = anyway ? null : await sameContact(supabase, data.client_id, data.email, data.phone);
    if (same) return { ok: false, error: `${contactName(same.contact)} already has ${same.words}. Open their page, or add anyway.`, duplicate: same.contact.id };
    if (data.tags?.length) data.tags = tagKeys(data.tags, await clientTags(supabase, data.client_id));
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
    if (rest.tags?.length) {
      // Task QF-2 (QA-1 C1): typed tags become the client's keys. The contact's own tags come first (review I3), so each stored tag comes
      // back exactly as stored: an unrelated save changes no tag and fires no tag event.
      const [{ data: stored, error }, known] = await Promise.all([
        supabase.from("contacts").select("tags").eq("client_id", client_id).eq("id", id).maybeSingle(),
        clientTags(supabase, client_id),
      ]);
      if (error) throw dbFailure(error, "read the contact's tags");
      rest.tags = tagKeys(rest.tags, [...(stored?.tags ?? []), ...known]);
    }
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
const filtersSchema = z.object({
  clientId: recordId(),
  tag: z.string().refine((tag) => tag === "" || TAG_FILTER.test(tag), "Tag not valid"),
  owner: z.union([z.literal(""), z.literal(NO_OWNER), z.guid({ error: "Choose an owner from the list" })]),
  leads: z
    .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }), sourceKey: z.string().regex(SOURCE_KEY).nullable(), noSource: z.boolean() })
    .nullable(),
});
const searchSchema = filtersSchema.extend({
  q: z.string().max(200, "Use 200 characters or fewer"),
  cursor: z.union([z.null(), z.strictObject({ after: recordId() }), z.strictObject({ before: recordId() })], { error: "Page not valid" }),
});

// The list's filters as the database functions take them (search_contacts and count_contacts).
const filterArgs = (data: z.output<typeof filtersSchema>) => ({
  p_client_id: data.clientId,
  p_tag: data.tag,
  p_owner: data.owner === "" || data.owner === NO_OWNER ? undefined : data.owner,
  p_no_owner: data.owner === NO_OWNER,
  ...(data.leads && {
    p_leads_from: data.leads.from,
    p_leads_to: data.leads.to,
    ...(data.leads.sourceKey && { p_source_key: data.leads.sourceKey }),
    p_no_source: data.leads.noSource,
  }),
});

// One page (50 contacts) of a client's contacts, newest first, by keyset (Task QF-4, QA-2 SC4: `cursor`, after the last row shown or before
// the first; none is the first page): those matching the search text
// (name, "first last", email or phone; blank matches all) that carry the tag (blank = any tag) and have the owner (blank = anyone's,
// NO_OWNER = none, else that person's user id; Task 86). The search runs in the
// database function search_contacts, called with rpc, which is a POST: the search text travels in the request body and
// never in a URL, so it stays out of the API logs (ruling 48).
export async function searchContacts(
  clientId: number,
  q: string,
  tag: string,
  cursor: ContactCursor = null,
  owner = "",
  leads: LeadsFilter | null = null, // engine Task 91: the leads of a month (and one source), from the Results page
): Promise<ActionResult<{ contacts: ContactListRow[]; hasMore: boolean; newer: boolean; restarted: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(searchSchema, { clientId, q, tag, cursor, owner, leads });
    // The function returns one row more than the page, newest first: it tells whether another page follows (`hasMore`, the last row, older)
    // or, before a cursor, whether a page before this one does (`newer`, the first row).
    const read = (cursor: ContactCursor) =>
      supabase.rpc("search_contacts", {
        ...filterArgs(data),
        p_q: data.q,
        ...(cursor && ("after" in cursor ? { p_after: cursor.after } : { p_before: cursor.before })),
      });
    let { data: rows, error } = await read(data.cursor);
    // Fix round 1 (Minor 3): a cursor that finds nothing (its contact deleted, an old link) starts again at the first page, said so
    // (`restarted`), never an empty page with no way back
    const restarted = !error && data.cursor !== null && (rows ?? []).length === 0;
    if (restarted) ({ data: rows, error } = await read(null));
    const back = !restarted && data.cursor !== null && "before" in data.cursor;
    // Code only: an error message can echo the arguments, which hold the search text, and that must not reach the log.
    if (error) throw dbFailure({ code: error.code }, "search the contacts");
    const found = rows ?? [];
    const extra = found.length > PAGE_SIZE;
    const shown = back ? found.slice(extra ? 1 : 0) : found.slice(0, PAGE_SIZE);
    // after a cursor newer rows are there (the cursor's own, at least); before one, older rows are
    const newer = back ? extra : data.cursor !== null && !restarted;
    return { ok: true, data: { contacts: shown.map(toListRow), hasMore: back || extra, newer, restarted } };
  });
}

// Task QF-4 (QA-2 SC4): how many contacts the list holds with these filters (no search text): exact up to 10,000, 10,001 past that (the
// database stops counting there, so a huge list never costs a full count).
export async function countContacts(clientId: number, tag: string, owner = "", leads: LeadsFilter | null = null): Promise<ActionResult<{ total: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(filtersSchema, { clientId, tag, owner, leads });
    const { data: total, error } = await supabase.rpc("count_contacts", filterArgs(data));
    if (error) throw dbFailure({ code: error.code }, "count the contacts");
    return { ok: true, data: { total: total ?? 0 } };
  });
}
