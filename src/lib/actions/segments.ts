"use server";

import { z } from "zod";
import type { Tables } from "@/lib/database.types";
import { segmentFilterSchema } from "@/lib/segments/schema";
import { attempt, begin, dbFailure, fail, invalid, recordId, requiredText } from "./common";
import type { ActionResult } from "./result";

const PAGE_SIZE = 50;

const saveSchema = z.object({
  clientId: recordId(),
  key: z.string().regex(/^[a-z0-9][a-z0-9_]{0,59}$/, "Use lower-case letters, numbers and underscores").optional(),
  name: requiredText("Enter a name"),
  filter: segmentFilterSchema,
});
const listSchema = z.object({ clientId: recordId(), segmentId: recordId(), page: z.int().min(0) });

// "VIP clients, 2026" -> "vip_clients_2026"; accents are dropped and other characters become one underscore.
const keyFromName = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .slice(0, 60)
    .replace(/^_+|_+$/g, "");

// Saves a new segment for a client and returns its id. The filter is checked here for shape only; the database
// checks it against the client's fields when the segment is listed.
export async function saveSegment(input: z.input<typeof saveSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(saveSchema, input);
    const key = data.key ?? keyFromName(data.name);
    if (!key) throw invalid({ name: "Use letters or numbers in the name" });
    const { data: rows, error } = await supabase
      .from("segments")
      .insert({ client_id: data.clientId, key, name: data.name, filter: data.filter })
      .select("id");
    if (error?.code === "23505") {
      throw invalid(data.key ? { key: "A segment with this key already exists" } : { name: "A segment with a similar name already exists" });
    }
    if (error) throw dbFailure(error, "save the segment");
    const row = rows?.[0];
    if (!row) throw fail("Could not save the segment. Please try again.");
    return { ok: true, data: { id: row.id } };
  });
}

// One page (50 contacts, `page` counts from 0) of the contacts that match a saved segment, in id order.
// ponytail: offset paging runs the whole segment for every page; page by id (keyset) if segments grow to many thousands.
export async function listSegmentContacts(
  clientId: number,
  segmentId: number,
  page: number,
): Promise<ActionResult<{ contacts: Tables<"contacts">[]; hasMore: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(listSchema, { clientId, segmentId, page });
    const { data: segment, error } = await supabase
      .from("segments")
      .select("filter")
      .eq("client_id", data.clientId)
      .eq("id", data.segmentId)
      .maybeSingle();
    if (error) throw dbFailure(error, "load the segment");
    if (!segment) throw fail("Segment not found.");

    const from = data.page * PAGE_SIZE;
    const { data: rows, error: listError } = await supabase
      .rpc("contacts_in_segment", { p_client_id: data.clientId, p_filter: segment.filter })
      // newest first, as the list without a segment (Task QF-4, QA-2 SC4). By page, not by keyset: contacts_in_segment builds the segment's
      // whole set before any order or range applies, so a keyset would read no fewer rows
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE); // one row more than the page: it tells whether another page follows
    if (listError?.code === "22023") throw fail("This segment's filter is not valid.");
    if (listError) throw dbFailure(listError, "list the contacts");
    return { ok: true, data: { contacts: (rows ?? []).slice(0, PAGE_SIZE), hasMore: (rows ?? []).length > PAGE_SIZE } };
  });
}
