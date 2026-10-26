// Task R6a-4 (spec pipeline step 8, feasibility §6 item 3): a "will not share" notice for email or personal information refuses the address;
// an SMS-only consent notice (about text messages) does not; the CCPA "Do Not Sell" link alone is not a notice. Fix round 1 (EN441, review
// C1): fail closed, so a notice phrased any common way, or one about personal information that also names a phone, refuses.
// tests/fixtures/outreach/notices.json: the brief's cases, every phrasing the review lists, ten more real-world variants, and sentences that
// are no notice (which must stay so).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { noTransferNotice } from "@/lib/outreach/site/notice";

const fixtures = JSON.parse(readFileSync("tests/fixtures/outreach/notices.json", "utf8")) as { text: string; notice: "email" | "sms_only" | null; from: string }[];

test("the fixture holds the review's fourteen phrasings, ten more variants and sentences with no notice", () => {
  expect(fixtures.filter((f) => f.from === "review C1")).toHaveLength(14);
  expect(fixtures.filter((f) => f.from === "variant").length).toBeGreaterThanOrEqual(10);
  expect(fixtures.filter((f) => f.notice === null).length).toBeGreaterThanOrEqual(10);
});

test.each(fixtures.map((f) => [f.notice, f.text] as const))("%s: %s", (notice, text) => {
  expect(noTransferNotice(text)).toBe(notice);
});
