// Grant writer Phase 4 Task 3 (spec §6.1; contract §9): the two packet sources. phase3Source refuses with GR120 until Task 26 switches the
// handoff on; fixtureSource reads a fixture file, and only scripts and tests may use it: no file under src/app or src/lib/actions names it
// or the fixture folder.
import { globSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { fixtureSource, phase3Source } from "@/lib/grants/writer/contract/source";

const db = {} as SupabaseClient<Database>; // neither source reads the database at this point

it("phase3Source refuses with GR120 until the research handoff is switched on", async () => {
  expect(await phase3Source.take(db, 1)).toEqual({ ok: false, code: "GR120" });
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
