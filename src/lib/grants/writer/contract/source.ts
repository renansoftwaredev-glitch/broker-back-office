// Grant writer Phase 4 Task 3 (spec §6.1; contract §9): where a writer input comes from. phase3Source takes Phase 3's packet under the
// member's session; until the integration sync point (Task 26) it refuses with GR120, so no live path exists before it can be verified.
// fixtureSource reads a hand-written fixture file; only scripts and tests use it (tests/unit/grants/writer/source.test.ts checks that no
// file under src/app or src/lib/actions does). Fixtures reach the database only through grant_writer_input_seed (seed-grant-writer.ts).
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { parseWriterInput, type WriterInputV1 } from "./packet-v1";

export type PacketTake = { ok: true; input: WriterInputV1 } | { ok: false; code: "GR100" | "GR120"; blocked?: string; step?: unknown };
export type PacketSource = { take(db: SupabaseClient<Database>, applicationId: number): Promise<PacketTake> };

// Task 26b builds the input from getWriterPacket and loadOpportunityHeader (extras.ts) and returns parseWriterInput's output; the caller
// stores that parsed input, re-serialized, through grant_writer_input_take, never the raw packet (Task 3 M1).
export const phase3Source: PacketSource = { take: async () => ({ ok: false, code: "GR120" }) };

// The input in the file at `path`, parsed; GR100 when it does not parse (the issues stay out: callers log codes only).
export const fixtureSource = (path: string): PacketSource => ({
  take: async () => {
    const parsed = parseWriterInput(JSON.parse(readFileSync(path, "utf8")));
    return parsed.ok ? { ok: true, input: parsed.input } : { ok: false, code: "GR100" };
  },
});
