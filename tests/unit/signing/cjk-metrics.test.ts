import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { cjkTable, FONT, TABLE } from "../../../scripts/cjk-metrics";

// C606: the fit and print checks measure CJK from this table instead of the 14 MB font, so it must be exactly the font's: every character
// the CJK font draws, at its own advance width. A changed font fails here until `npx tsx scripts/cjk-metrics.ts` is run again.
test("C606: the CJK widths table is the font's own, character for character", () => {
  expect(JSON.parse(readFileSync(TABLE, "utf8"))).toEqual(cjkTable(new Uint8Array(readFileSync(FONT))));
});
