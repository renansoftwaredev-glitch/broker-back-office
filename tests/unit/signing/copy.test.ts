import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// M17: no screen, email or PDF of signing promises legal effect. Every file that holds signing copy is read, comments included (the
// words have no business there either).
const FILES = [
  ...globSync("src/lib/signing/*.ts"),
  ...globSync("src/app/(public)/s/**/*.{ts,tsx}"),
  "src/components/signature-pad.tsx",
  "src/lib/actions/signing.ts",
];
const PROMISES = /legally binding|valid in court|compliant|\bESIGN\b|\bUETA\b/i;

test("no signing copy promises legal effect", () => {
  expect(FILES.length).toBeGreaterThanOrEqual(12);
  for (const file of FILES) expect(readFileSync(file, "utf8"), file).not.toMatch(PROMISES);
});
