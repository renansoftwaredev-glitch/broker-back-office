import { expect, test } from "vitest";
import { answerFindings, faqFinding } from "@/lib/business-audit/answer-rules";
import { parsePage } from "@/lib/business-audit/parse";
import { siteFindings } from "@/lib/business-audit/site-rules";
import { parseSpeed, speedFindings } from "@/lib/business-audit/speed";
import { readFileSync } from "node:fs";

// Audit Batch C fix round 1, I1 (Ruling EN396 (4)): every date a prospect reads is the account's day, never UTC's. At 02:00 UTC on Oct 25 it
// is still Oct 24 in Chicago.
const LATE = "2026-10-25T02:00:00.000Z";
const ZONE = "America/Chicago";
const FILLER = "<p>We care for every client with skill and attention. Our team is glad to help you, and we look forward to seeing you soon.</p>";
const home = parsePage("https://lumen.example/", `<html><head><title>Lumen</title></head><body><h1>Lumen</h1>${FILLER}</body></html>`);

test("the answer sample's sentence is dated in the account's zone", () => {
  const out = answerFindings({ run_at: LATE, model: "claude-haiku-5-5", searches: 0, cost_microcents: 0, items: [{ question: "q", named: false, cited: [], excerpt: "" }] },
    { category: "med spa", city: "Austin", zone: ZONE });
  expect(out[0]!.sentence).toMatch(/ on Oct 24, 2026, /);
});

test("the FAQ gap is dated in the account's zone", () => {
  expect(faqFinding(home, LATE, ZONE)[0]!.sentence).toMatch(/\(read Oct 24, 2026\)\.$/);
  expect(faqFinding(home, LATE)[0]!.sentence).toMatch(/\(read Oct 25, 2026\)\.$/); // no zone given: UTC, as before
});

test("the site's gaps are dated in the account's zone", () => {
  const findings = siteFindings({ pages: [home], partial: [], capturedAt: LATE, detections: [], pack: null, zone: ZONE,
    https: { used: true, certificate_ok: true, redirects_to_https: true, hsts: true }, googlebotBlocked: false });
  const booking = findings.find((f) => f.key === "no_online_booking")!;
  expect(booking.sentence).toBe("We did not find a way to book online on the 1 page we read on Oct 24, 2026.");
});

test("the speed test's findings are dated in the account's zone", () => {
  const facts = { ...parseSpeed(JSON.parse(readFileSync("tests/fixtures/business-audit/psi-poor.json", "utf8"))), run_at: LATE };
  const dated = speedFindings(facts, "https://lumen.example/", ZONE).filter((f) => /\d{4}/.test(f.sentence));
  expect(dated.length).toBeGreaterThan(0);
  for (const f of dated) expect(f.sentence, f.key).toMatch(/Oct 24, 2026/);
});
