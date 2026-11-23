// Grant writer Phase 4 Task 3 (spec §6.1; contract §9): the two packet sources. Task 26b: phase3Source takes Phase 3's packet (stood in
// here; tests/integration/grants/writer-contract.test.ts takes it from live rows) and gives GR100 for each block, a grant header it cannot
// read, or an input that does not parse; fixtureSource reads a fixture file, and only scripts and tests may use it: no file under src/app or
// src/lib/actions names it or the fixture folder.
import { globSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database.types";
import type { PacketBlock } from "@/lib/grants/handoff/types";
import { fixtureSource, phase3Source } from "@/lib/grants/writer/contract/source";

const phase3 = vi.hoisted(() => ({ packet: null as unknown, header: null as unknown }));
vi.mock("@/lib/grants/handoff/packet", () => ({ getWriterPacket: async () => phase3.packet }));
vi.mock("@/lib/grants/writer/contract/extras", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/writer/contract/extras")>()), loadOpportunityHeader: async () => phase3.header,
}));

const db = {} as SupabaseClient<Database>; // the sources' reads are stood in
const nsf = () => JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8"));
const live = () => {
  const { packet, opportunity } = nsf();
  return { packet, opportunity: { ...opportunity, dataOrigin: "live" } };
};

it("phase3Source gives Phase 3's packet with the grant header as a parsed live input", async () => {
  const { packet, opportunity } = live();
  Object.assign(phase3, { packet, header: opportunity });
  const taken = await phase3Source.take(db, packet.application.id);
  expect(taken).toMatchObject({ ok: true, input: { contractVersion: "writer-packet/1", origin: "phase3", dataOrigin: "live", packet, opportunity } });
  expect(taken.ok && Object.keys(taken.input)).toEqual(["contractVersion", "origin", "dataOrigin", "takenAt", "packet", "opportunity"]);
});

it("phase3Source gives GR100 with Phase 3's block and step for each of the nine blocks", async () => {
  const blocks: PacketBlock[] = ["not_eligible", "grant_closed", "profile_not_approved", "brief_missing", "brief_not_approved", "brief_stale",
    "recommendation_not_proceed", "disclosure_missing", "test_data"];
  for (const blocked of blocks) {
    const step = { key: "brief", title: "Strategy brief", why: "x", state: "current", who: "you", action: null, blockedBy: "y" };
    phase3.packet = { blocked, step };
    expect(await phase3Source.take(db, 1), blocked).toEqual({ ok: false, code: "GR100", blocked, step });
  }
});

it("phase3Source gives GR100 when the member reads no such grant, and GR100 with no issues for an input that does not parse", async () => {
  const { packet, opportunity } = live();
  Object.assign(phase3, { packet, header: null });
  expect(await phase3Source.take(db, 1)).toEqual({ ok: false, code: "GR100" });
  Object.assign(phase3, { packet: { ...packet, notes: "a field Phase 3 does not send" }, header: opportunity });
  expect(await phase3Source.take(db, 1)).toEqual({ ok: false, code: "GR100" });
  Object.assign(phase3, { packet, header: { ...opportunity, dataOrigin: "simulated" } }); // a live packet on a grant that is not live
  expect(await phase3Source.take(db, 1)).toEqual({ ok: false, code: "GR100" });
});

it("fixtureSource gives a fixture file as a parsed input, and GR100 for one that does not parse", async () => {
  const taken = await fixtureSource("tests/fixtures/grants/writer/packets/nsf-rubric-full.json").take(db, 1);
  expect(taken).toMatchObject({ ok: true, input: { origin: "fixture", dataOrigin: "fixture", contractVersion: "writer-packet/1" } });
  const bad = join(tmpdir(), `writer-source-${process.pid}.json`);
  writeFileSync(bad, JSON.stringify({ contractVersion: "writer-packet/2" }));
  try {
    expect(await fixtureSource(bad).take(db, 1)).toEqual({ ok: false, code: "GR100" });
  } finally {
    rmSync(bad, { force: true });
  }
});

it("no file under src/app or src/lib/actions uses the fixture source or the fixture folder", () => {
  const files = globSync("src/{app,lib/actions}/**/*.{ts,tsx}");
  expect(files.length).toBeGreaterThan(0);
  const users = files.filter((file) => /fixtureSource|tests\/fixtures\/grants\/writer/.test(readFileSync(file, "utf8")));
  expect(users).toEqual([]);
});
