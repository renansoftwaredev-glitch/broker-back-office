// Grant writer Phase 4 Task 3 (spec §6.1; contract §9): where a writer input comes from. phase3Source takes Phase 3's packet under the
// member's session (Task 26b); fixtureSource reads a hand-written fixture file; only scripts and tests use it
// (tests/unit/grants/writer/source.test.ts checks that no file under src/app or src/lib/actions does). Fixtures reach the database only
// through grant_writer_input_seed (seed-grant-writer.ts).
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { GuideStep } from "@/lib/grants/guide/steps";
import { getWriterPacket } from "@/lib/grants/handoff/packet";
import type { PacketBlock } from "@/lib/grants/handoff/types";
import { loadOpportunityHeader } from "./extras";
import { CONTRACT_VERSION, parseWriterInput, type WriterInputV1 } from "./packet-v1";

export type PacketTake = { ok: true; input: WriterInputV1 } | { ok: false; code: "GR100"; blocked?: PacketBlock; step?: GuideStep };
export type PacketSource = { take(db: SupabaseClient<Database>, applicationId: number): Promise<PacketTake> };

// Task 26b (contract §1, §3): Phase 3's packet for the application under `db` (the member's session), with the grant header Phase 4 reads
// itself, validated. GR100 when Phase 3 blocks it (with its block and the guide's next step), when the member reads no such grant or its
// record does not fit the header, or when the input does not parse (the issues stay out: callers log codes only). The caller stores the
// parsed input, re-serialized, through grant_writer_input_take, never the raw packet (Task 3 M1).
export const phase3Source: PacketSource = {
  take: async (db, applicationId) => {
    const packet = await getWriterPacket(db, applicationId);
    if ("blocked" in packet) return { ok: false, code: "GR100", blocked: packet.blocked, step: packet.step };
    const opportunity = await loadOpportunityHeader(db, packet.application.opportunityId);
    if (!opportunity) return { ok: false, code: "GR100" };
    const parsed = parseWriterInput({
      contractVersion: CONTRACT_VERSION, origin: "phase3", dataOrigin: "live", takenAt: new Date().toISOString(), packet, opportunity,
    });
    return parsed.ok ? { ok: true, input: parsed.input } : { ok: false, code: "GR100" };
  },
};

// The input in the file at `path`, parsed; GR100 when it does not parse (the issues stay out: callers log codes only).
export const fixtureSource = (path: string): PacketSource => ({
  take: async () => {
    const parsed = parseWriterInput(JSON.parse(readFileSync(path, "utf8")));
    return parsed.ok ? { ok: true, input: parsed.input } : { ok: false, code: "GR100" };
  },
});
