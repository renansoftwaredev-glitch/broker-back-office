// Task DS-2 (demo-sprint-spec.md §2 D-c, D-d): a demo prospect, read through the member's own session, so row-level security lets only an
// owner of its agency see it (MFA, a live session, its client not in Deleted). Every demo page and action loads the row this way before any
// service-role call (D-c). Not a "use server" file: it takes the caller's Supabase client, and an export there would be callable from the
// browser.
import type { Supabase } from "@/lib/actions/common";
import type { Tables } from "@/lib/database.types";
import { row } from "@/lib/data/load";

export type Prospect = Tables<"demo_prospects">;

/** The prospect with this id, or null when it does not exist or the signed-in member is not an owner of its agency. */
export async function loadProspect(supabase: Supabase, id: number): Promise<Prospect | null> {
  return row(await supabase.from("demo_prospects").select("*").eq("id", id).maybeSingle(), "load the demo prospect");
}
