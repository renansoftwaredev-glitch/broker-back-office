// Grant intelligence global constraint: every GR code a grants migration raises has its words in CODE_MESSAGES (Task 13 fix round 1,
// ruling T13-m), and the codes Task 13 added carry their exact words.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";

const dir = join("supabase", "migrations");
const raised = new Set(
  readdirSync(dir)
    .filter((f) => /_grants_[a-z_]+\.sql$/.test(f))
    .flatMap((f) => [...readFileSync(join(dir, f), "utf8").matchAll(/errcode = '(GR\d{3})'/g)].flatMap((m) => (m[1] ? [m[1]] : []))),
);

test("every GR code the grants migrations raise has words", () => {
  expect(raised.size).toBeGreaterThanOrEqual(10);
  for (const code of raised) expect(CODE_MESSAGES[code], code).toMatch(/^[A-Z].+\.$/);
});

test("Task 13's codes say exactly what global-constraints.md says", () => {
  expect(CODE_MESSAGES.GR007).toBe("This review cannot be approved while official documents are missing.");
  expect(CODE_MESSAGES.GR008).toBe("Test data can only be written by the seed scripts.");
  expect(CODE_MESSAGES.GR012).toBe("Approve or reject each staff rule on this grant before approving the review.");
  expect(CODE_MESSAGES.GR013).toBe("This grant changed after the review was saved. Save the review again before approving it.");
});

// Phase 5 (C-9): every code GR501 to GR519 has words, and the ones Task 1 raises say exactly what spec §5.10 says
test("Phase 5's codes have words", () => {
  for (let n = 501; n <= 519; n++) expect(CODE_MESSAGES[`GR${n}`], `GR${n}`).toMatch(/^[A-Z].+\.$/);
  expect(CODE_MESSAGES.GR501).toBe("Choose a person who works on this customer's grants.");
  expect(CODE_MESSAGES.GR512).toBe("This application is being prepared outside the platform, so the strategy steps do not apply.");
  expect(CODE_MESSAGES.GR518).toBe("Approve this version inside the agency first.");
  expect(CODE_MESSAGES.GR519).toBe("The follow-up date is before the client submitted the application. Choose a date after the submission.");
});
