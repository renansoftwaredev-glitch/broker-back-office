// Task R6d-1 fix round 1 (Ruling EN468 Q6): every source of an outreach block (private.outreach_blocks.source, the newest check) has words, the
// sources R6d-1 added ("bounce", "not_interested") included, for any page that says why an address is blocked.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { BLOCK_SOURCE_WORDS } from "@/lib/outreach/lead-words";

test("each block source the database allows has words, and only those", () => {
  const dir = join(process.cwd(), "supabase/migrations");
  const newest = readdirSync(dir).sort().map((f) => readFileSync(join(dir, f), "utf8")).filter((t) => t.includes("outreach_blocks_source_check check (source in (")).at(-1)!;
  const sources = /outreach_blocks_source_check check \(source in \(([^)]*)\)\)/.exec(newest)![1]!.split(",").map((s) => s.trim().replace(/'/g, ""));
  expect(sources).toContain("bounce");
  expect(sources).toContain("not_interested");
  expect(Object.keys(BLOCK_SOURCE_WORDS).sort()).toEqual([...sources].sort());
  for (const words of Object.values(BLOCK_SOURCE_WORDS)) expect(words).toMatch(/^[A-Z][^.]*[a-z)]$/);
});
