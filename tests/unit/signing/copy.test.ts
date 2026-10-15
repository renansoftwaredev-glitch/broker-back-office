import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// M17: no screen, email or PDF of signing promises legal effect. Every file that holds signing copy is read, comments included (the
// words have no business there either).
const FILES = [
  ...globSync("src/lib/signing/*.ts"),
  ...globSync("src/app/(public)/s/**/*.{ts,tsx}"),
  "src/components/signature-pad.tsx",
  "src/lib/actions/signing.ts",
  // Task 84b: the staff screens
  ...globSync("src/app/(app)/clients/*/documents/**/*.{ts,tsx}"),
  "src/components/send-for-signature-form.tsx",
  "src/components/signing-events.tsx",
  "src/components/signing-buttons.tsx",
  // Task 85b: the field editor, the page drawer and the signer's fields
  "src/components/signing-field-editor.tsx",
  "src/components/pdf-pages.tsx",
  "src/components/signing-fields-form.tsx",
  // Task 87: Send to many
  "src/components/bulk-send-form.tsx",
];
const PROMISES = /legally binding|valid in court|compliant|\bESIGN\b|\bUETA\b/i;

test("no signing copy promises legal effect", () => {
  expect(FILES.length).toBeGreaterThanOrEqual(12);
  for (const file of FILES) expect(readFileSync(file, "utf8"), file).not.toMatch(PROMISES);
});

test("no staff signing screen promises legal effect", () => {
  const staff = FILES.filter((f) => f.replaceAll("\\", "/").includes("/documents/") || /send-for-signature|signing-events|signing-buttons/.test(f));
  expect(staff.length).toBeGreaterThanOrEqual(6); // the Documents tab, the request page, the signed copy route, the form, the events, the buttons
  for (const file of staff) expect(readFileSync(file, "utf8"), file).not.toMatch(PROMISES);
});
