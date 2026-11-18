// Grant writer Phase 4 Task 12 (spec §10.6): whether the research an input froze is still current.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { inputCurrent } from "@/lib/grants/writer/contract/currency";

const db = {} as SupabaseClient<Database>; // a fixture's currency reads no row

describe("inputCurrent", () => {
  it("a fixture input is current until a newer input supersedes it", async () => {
    expect(await inputCurrent(db, { origin: "fixture", superseded_at: null })).toBe(true);
    expect(await inputCurrent(db, { origin: "fixture", superseded_at: "2026-11-18T10:00:00Z" })).toBe(false);
  });

  it("a Phase 3 input is never current before Task 26 asks Phase 3 (none can exist yet)", async () => {
    expect(await inputCurrent(db, { origin: "phase3", superseded_at: null })).toBe(false);
  });
});
