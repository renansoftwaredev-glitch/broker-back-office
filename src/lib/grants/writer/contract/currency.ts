// Grant writer Phase 4 Task 12 (spec §10.6; contract §8.2): whether the research an input froze is still current. Model jobs and their
// requests ask before any spend, and stop (stale, GR101) when it is not.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";

export type InputRow = Pick<Tables<"grant_writer_inputs">, "origin" | "superseded_at">;

// A fixture input is current while no newer input supersedes it. shortcut: a phase3 input is never current here; none can exist before
// Task 26 (grant_writer_input_take refuses GR120), which asks Phase 3's packetIsCurrent with `db` instead.
export async function inputCurrent(db: SupabaseClient<Database> | ScopedDb, input: InputRow): Promise<boolean> {
  return input.origin === "fixture" && input.superseded_at === null;
}
