import "server-only";
import { z } from "zod";
import { begin, dbFailure, recordId } from "@/lib/actions/common";
import { contactName, formatPhone } from "@/lib/contacts/phone";
import { formatMoney } from "@/lib/format";
import { attentionCount } from "@/lib/nav";
import type { PaletteEntry } from "@/lib/palette";

// The app shell's reads (Task 96): the sidebar's count on Workflows, and the find-anything palette's workflows and search. They are served by
// POST /api/shell (a Route Handler), not by server actions: the browser sends server actions one at a time, and a background read must never
// hold up a save or a page change behind it. POST keeps the palette's search text in the request body, never in an address or a log
// (ruling 48). Every read goes through the member's row-level security.

// What the shell asks for. `clientId` null: every client the member reaches (the palette's "/" search, or the agency level).
export const shellRequest = z.discriminatedUnion("what", [
  z.object({ what: z.literal("attention"), clientId: recordId() }),
  z.object({ what: z.literal("workflows"), clientId: recordId() }),
  z.object({ what: z.literal("search"), clientId: recordId().nullable(), q: z.string().trim().min(2).max(100) }),
]);
export type ShellRequest = z.input<typeof shellRequest>;

/** How many things in the client's workflows need attention: one count-only read (workflow_problems, review M2), not the whole list. */
async function attention(clientId: number): Promise<number> {
  const { supabase } = await begin(z.object({}), {});
  const { data, error } = await supabase.rpc("workflow_problems", { p_client_id: clientId });
  if (error) throw dbFailure({ code: error.code }, "count the workflows needing attention");
  return attentionCount(data ?? []);
}

/** The client's workflows not in the trash, by name: the palette matches them in the browser. */
async function workflows(clientId: number): Promise<{ id: number; name: string }[]> {
  const { supabase } = await begin(z.object({}), {});
  const { data, error } = await supabase.from("workflows").select("id, name").eq("client_id", clientId).is("deleted_at", null).order("name").order("id");
  if (error) throw dbFailure({ code: error.code }, "load the workflows");
  return data ?? [];
}

/** Contacts and deals matching the text, in one client or every client the member reaches, as palette entries. */
async function search(clientId: number | null, q: string): Promise<PaletteEntry[]> {
  const { supabase } = await begin(z.object({}), {});
  const { data, error } = await supabase.rpc("palette_search", { p_q: q, ...(clientId === null ? {} : { p_client_id: clientId }) });
  // the code only: an error's message can echo the arguments, which hold the search text
  if (error) throw dbFailure({ code: error.code }, "search");
  const across = clientId === null; // name the client when the search spans them
  return (data ?? []).map((row): PaletteEntry => {
    const where = across && row.client_name ? [row.client_name] : [];
    if (row.kind === "deal") {
      return {
        id: `deal:${row.id}`,
        group: "Deals",
        label: row.deal_name ?? "Deal",
        detail: ["Deal", ...where, row.pipeline_name, row.stage_name, row.value_cents === null ? null : formatMoney(row.value_cents)].filter(Boolean).join(" · "),
        href: `/clients/${row.client_id}/opportunities/${row.id}`,
        icon: "deal",
      };
    }
    const person = { first_name: row.first_name ?? null, last_name: row.last_name ?? null, email: row.email ?? null, phone: row.phone ?? null };
    return {
      id: `contact:${row.id}`,
      group: "Contacts",
      label: contactName(person),
      detail: ["Contact", ...where, formatPhone(person.phone) || null, person.email].filter(Boolean).join(" · "),
      href: `/clients/${row.client_id}/contacts/${row.id}`,
      icon: "contact",
    };
  });
}

export async function readShell(request: z.output<typeof shellRequest>) {
  if (request.what === "attention") return { count: await attention(request.clientId) };
  if (request.what === "workflows") return { workflows: await workflows(request.clientId) };
  return { entries: await search(request.clientId, request.q) };
}
