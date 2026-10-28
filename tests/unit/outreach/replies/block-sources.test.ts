// Task R6d-1 fix round 1 (Ruling EN468 Q6): every source of an outreach block (private.outreach_blocks.source, the newest check) has words, the
// sources R6d-1 added ("bounce", "not_interested") included, for any page that says why an address is blocked.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { BLOCK_SOURCE_WORDS, stopKeptWords } from "@/lib/outreach/lead-words";

test("each block source the database allows has words, and only those", () => {
  const dir = join(process.cwd(), "supabase/migrations");
  const newest = readdirSync(dir).sort().map((f) => readFileSync(join(dir, f), "utf8")).filter((t) => t.includes("outreach_blocks_source_check check (source in (")).at(-1)!;
  const sources = /outreach_blocks_source_check check \(source in \(([^)]*)\)\)/.exec(newest)![1]!.split(",").map((s) => s.trim().replace(/'/g, ""));
  expect(sources).toContain("bounce");
  expect(sources).toContain("not_interested");
  expect(Object.keys(BLOCK_SOURCE_WORDS).sort()).toEqual([...sources].sort());
  for (const words of Object.values(BLOCK_SOURCE_WORDS)) expect(words).toMatch(/^[A-Z][^.]*[a-z)]$/);
});

// EN472 W3: why a stop the stop words read has no lift (outreach_stop_blocks' kept_by: another block's source, the used link, another reply)
test("says why a kept stop has no lift", () => {
  expect(stopKeptWords("link")).toBe("No lift: this address is blocked for another reason too. Used the stop link in a prospecting email.");
  expect(stopKeptWords("manual")).toBe("No lift: this address is blocked for another reason too. Added to Do not contact by a person.");
  expect(stopKeptWords("erasure")).toBe("No lift: this address is blocked for another reason too. Erased on request.");
  expect(stopKeptWords("reply")).toBe("No lift: this address is blocked for another reason too. Another reply from it asked to stop, called our email spam or said not interested.");
  expect(stopKeptWords("something_new")).toBe("No lift: this address is blocked for another reason too.");
});
