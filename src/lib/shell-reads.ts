import "server-only";
import { z } from "zod";
import { begin, dbFailure, recordId } from "@/lib/actions/common";
import { countNeedsAttention } from "@/lib/automation/attention";
import { contactName, formatPhone } from "@/lib/contacts/phone";
import { formatMoney } from "@/lib/format";
import type { PaletteEntry } from "@/lib/palette";

// The app shell's reads (Task 96): the sidebar's counts on Workflows and Conversations (Task R4a-1), and the find-anything palette's workflows and search. They are served by
// POST /api/shell (a Route Handler), not by server actions: the browser sends server actions one at a time, and a background read must never
// hold up a save or a page change behind it. POST keeps the palette's search text in the request body, never in an address or a log
// (ruling 48). Every read goes through the member's row-level security.

// What the shell asks for. `clientId` null: every client the member reaches (the palette's "/" search, or the agency level).
export const shellRequest = z.discriminatedUnion("what", [
  z.object({ what: z.literal("attention"), clientId: recordId() }),
  z.object({ what: z.literal("unread"), clientId: recordId() }),
  z.object({ what: z.literal("prospecting"), clientId: recordId() }),
  z.object({ what: z.literal("grantReview"), clientId: recordId() }),
  z.object({ what: z.literal("grantPrograms"), clientId: recordId() }),
  z.object({ what: z.literal("workflows"), clientId: recordId() }),
  z.object({ what: z.literal("search"), clientId: recordId().nullable(), q: z.string().trim().min(2).max(100) }),
]);
export type ShellRequest = z.input<typeof shellRequest>;

/** How many of the client's workflows the list's "Needs attention" view shows: the same rule, counted without building the list (EN205). */
async function attention(clientId: number): Promise<number> {
  const { supabase } = await begin(z.object({}), {});
  return countNeedsAttention(clientId, { supabase });
}

/** How many of the client's conversations are unread (archived ones left out): the inbox's All tab count (conversation_counts, Task R4a-1). */
async function unread(clientId: number): Promise<number> {
  const { supabase } = await begin(z.object({}), {});
  const { data, error } = await supabase.rpc("conversation_counts", { p_client: clientId });
  if (error) throw dbFailure({ code: error.code }, "count the unread conversations");
  return Number((data as { all?: number } | null)?.all ?? 0);
}

/**
 * Task R6b-4 (carry C231): what waits for a person in Prospecting: the Ready leads (each with its first email, wherever that email is
 * reviewed) and the follow-ups in To review. Only Trifecta's own account has leads; any other account counts nothing (row-level security).
 */
// Fix round 1 (EN467, B1, B14): Trifecta's own account first (any other answers 0 and reads nothing else), then a head count and the
// queue's counts only (outreach_review_queue with no ids)
async function prospecting(clientId: number): Promise<number> {
  const { supabase } = await begin(z.object({}), {});
  const own = await supabase.rpc("is_trifecta_account", { p_client_id: clientId });
  if (own.error) throw dbFailure({ code: own.error.code }, "check the account");
  if (own.data !== true) return 0;
  const [ready, queue] = await Promise.all([
    supabase.from("outbound_leads").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("state", "ready"),
    supabase.rpc("outreach_review_queue", { p_client_id: clientId, p_limit: 0 }),
  ]);
  if (ready.error) throw dbFailure({ code: ready.error.code }, "count the leads waiting");
  if (queue.error) throw dbFailure({ code: queue.error.code }, "count To review");
  return (ready.count ?? 0) + ((queue.data as { followups?: number } | null)?.followups ?? 0);
}

/**
 * Grant intelligence Task 22 (spec §3.3; carried from Task 8): what waits on the grants Review page (staff-entered grants, staff rules,
 * requirement reviews, re-checks due and documents due for disposal), counted by the database in one read. Owners and admins only: the
 * sidebar asks only for them, and the database refuses anyone else (GR004).
 */
async function grantReview(clientId: number): Promise<number> {
  const { supabase } = await begin(z.object({}), {});
  const { data, error } = await supabase.rpc("grant_review_counts", { p_client_id: clientId });
  if (error) throw dbFailure({ code: error.code }, "count the grant reviews waiting");
  return Object.values((data ?? {}) as Record<string, unknown>).reduce<number>((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
}

/**
 * Phase 3 Task 44 (spec §16.1): what waits on Programs to verify (the agency's leads new or in review and its flagged programs), counted by the
 * database in one read. Any staff member of the client's agency who reaches the client; anyone else gets 0.
 */
async function grantPrograms(clientId: number): Promise<number> {
  const { supabase } = await begin(z.object({}), {});
  const { data, error } = await supabase.rpc("grant_program_queue_count", { p_client_id: clientId });
  if (error) throw dbFailure({ code: error.code }, "count the programs to verify");
  return data ?? 0;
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
  if (request.what === "unread") return { count: await unread(request.clientId) };
  if (request.what === "prospecting") return { count: await prospecting(request.clientId) };
  if (request.what === "grantReview") return { count: await grantReview(request.clientId) };
  if (request.what === "grantPrograms") return { count: await grantPrograms(request.clientId) };
  if (request.what === "workflows") return { workflows: await workflows(request.clientId) };
  return { entries: await search(request.clientId, request.q) };
}
