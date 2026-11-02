"use server";

// Task R5d-4 (D23): a client's own appointment statuses (Settings, Calendars, Statuses: owners and admins; the database refuses anyone else,
// CR007) and each person's saved lists of the Calendar's List view. Thin: zod first, then the member's own session; the definer functions
// check again and answer with a code (BK037 not offered, BK038 the 20 limit, BK039 a name taken), shown in words (CODE_MESSAGES).
import { refresh } from "next/cache";
import { z } from "zod";
import { SETTABLE, STATUS_NAME_MAX, SYSTEM_STATUSES } from "@/lib/calendars/statuses";
import type { CalendarColor } from "@/lib/calendars/words";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, recordId, requiredText } from "./common";
import type { ActionResult } from "./result";

const done = <T>(data: T): ActionResult<T> => {
  refresh();
  return { ok: true, data };
};
const COLORS = ["blue", "violet", "green", "amber", "rose", "teal", "slate"] as const satisfies readonly CalendarColor[];
const statusName = requiredText("Name the status", STATUS_NAME_MAX).refine((v) => !/[\x00-\x1f\x7f]/.test(v), "Use one line of text");

const saveSchema = z.object({
  clientId: recordId(),
  id: recordId().nullish(),
  name: statusName,
  color: z.enum(COLORS, "Choose a color"),
  under: z.enum(SETTABLE, "Choose what it counts as"),
  sort: z.int().min(0).max(1000),
});

/** Adds one of the client's own statuses (no id) or changes its name, color and place. Returns its id. */
export async function saveStatus(input: z.input<typeof saveSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(saveSchema, input);
    const { data: id, error } = await supabase.rpc("appointment_status_save", {
      p_client_id: data.clientId,
      p_id: (data.id ?? null) as number, // the generated types call every argument non-null; null makes a new one
      p_name: data.name,
      p_color: data.color,
      p_under: data.under,
      p_sort: data.sort,
    });
    if (error) throw dbFailure(error, "save the status");
    return done({ id: id as number });
  });
}

const renameSchema = z.object({
  clientId: recordId(),
  status: z.enum(SYSTEM_STATUSES, "Choose a status"),
  name: z.string().trim().max(STATUS_NAME_MAX, `Use ${STATUS_NAME_MAX} characters or fewer`).refine((v) => !/[\x00-\x1f\x7f]/.test(v), "Use one line of text"),
});

/** How a main status reads on the client's screens; empty puts its usual name back. */
export async function renameStatus(input: z.input<typeof renameSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(renameSchema, input);
    const { error } = await supabase.rpc("appointment_status_rename", { p_client_id: data.clientId, p_status: data.status, p_name: data.name });
    if (error) throw dbFailure(error, "rename the status");
    return done(true as const);
  });
}

/** Removes a status: deleted when no appointment has it, else archived. Says which. */
export async function removeStatus(input: { id: number }): Promise<ActionResult<{ outcome: "deleted" | "archived" }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { data: outcome, error } = await supabase.rpc("appointment_status_remove", { p_id: data.id });
    if (error) throw dbFailure(error, "remove the status");
    return done({ outcome: outcome === "archived" ? "archived" : "deleted" });
  });
}

/** Offers an archived status again. */
export async function restoreStatus(input: { id: number }): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { error } = await supabase.rpc("appointment_status_restore", { p_id: data.id });
    if (error) throw dbFailure(error, "restore the status");
    return done(true as const);
  });
}

const reorderSchema = z.object({ clientId: recordId(), ids: z.array(recordId()).min(1).max(1000) });

/** Puts the client's own statuses in this order (Move up and Move down): each one whose place changed is saved with its new place. `ids`
 *  lists every custom status of the client still offered once (fix round 1, m2: an archived one keeps its place and is never saved again,
 *  so a name reused since cannot stop a move); anything else (a stale or foreign list) reads as not offered. */
// ponytail: one save per moved status, not one transaction (as reorderServices); a failure halfway leaves the order part-way.
export async function reorderStatuses(input: z.input<typeof reorderSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reorderSchema, input);
    const read = await supabase
      .from("appointment_statuses")
      .select("id, status, name, color, sort")
      .eq("client_id", data.clientId)
      .eq("custom", true)
      .is("archived_at", null);
    if (read.error) throw dbFailure(read.error, "load the statuses");
    const statuses = new Map((read.data ?? []).map((s) => [s.id, s]));
    if (data.ids.length !== statuses.size || new Set(data.ids).size !== data.ids.length || data.ids.some((id) => !statuses.has(id))) throw fail(CODE_MESSAGES.BK037!);
    for (const [sort, id] of data.ids.entries()) {
      const s = statuses.get(id)!;
      if (s.sort === sort) continue;
      const { error } = await supabase.rpc("appointment_status_save", { p_client_id: data.clientId, p_id: id, p_name: s.name, p_color: s.color!, p_under: s.status, p_sort: sort });
      if (error) throw dbFailure(error, "move the status");
    }
    return done(true as const);
  });
}

// ---------------------------------------------------------------- saved lists (each person's own)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const listSchema = z.object({
  clientId: recordId(),
  name: requiredText("Name the list", 60).refine((v) => !/[\x00-\x1f\x7f]/.test(v), "Use one line of text"),
  status: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).nullish(),
  cal: z.array(z.string().regex(/^(\d{1,18}|none)$/)).max(50),
  who: z.array(z.string().regex(UUID)).max(50),
  days: z.int().min(1).max(366),
});

/** Saves the List view's filters under a name, for the signed-in person only (row-level security). */
export async function saveList(input: z.input<typeof listSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(listSchema, input);
    const { data: saved, error } = await supabase
      .from("appointment_lists")
      .insert({ client_id: data.clientId, name: data.name, status: data.status ?? null, calendars: data.cal, people: data.who, days: data.days })
      .select("id")
      .single();
    if (error) throw error.code === "23505" ? fail("You have a list with this name. Choose another name.") : dbFailure(error, "save the list");
    return done({ id: saved.id });
  });
}

/** Removes one of the signed-in person's saved lists. */
export async function deleteList(input: { id: number }): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { error } = await supabase.from("appointment_lists").delete().eq("id", data.id);
    if (error) throw dbFailure(error, "remove the list");
    return done(true as const);
  });
}
