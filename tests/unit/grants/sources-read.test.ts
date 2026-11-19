// Phase 3 Task 26 fix round 1 (T24-d, ruling T26-b): once research is built, a document the research reads whose current version it has not
// read says "Not read for this grant yet": the funder's documents and the grant's own alike (a document added outside the grant record is
// counted but not read until its batch is queued). A document never fetched has no version to read and says Not fetched yet instead.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SourcesRead } from "@/components/grants/sources-read";
import type { ResearchSource } from "@/lib/grants/data";

const source = (id: number, title: string, funderLevel: boolean, currentVersionId: number | null, cannotRead: string | null = null): ResearchSource => ({
  id, title, versionLabel: null, docType: "notice", funderLevel, sourceUrl: `https://www.grants.gov/${id}.pdf`, licenceStatus: "public_domain_us_gov", licenceScope: null,
  reviewed: true, retrievedAt: currentVersionId ? "2026-11-03T15:00:00Z" : null, lastCheckedAt: null, lastCheckCode: null, dataOrigin: "live", citable: "text", currentVersionId,
  cannotRead,
});
const html = (readVersionIds: number[] | null) => renderToStaticMarkup(createElement(SourcesRead, {
  sources: [source(1, "Own read", false, 10), source(2, "Own unread", false, 20), source(3, "Own never fetched", false, null), source(4, "Funder unread", true, 40)],
  timeZone: "UTC",
  readVersionIds,
}));
const item = (markup: string, title: string) => markup.match(new RegExp(`<li aria-label="${title}"[\\s\\S]*?</li>`))?.[0] ?? "";

test("the grant's own documents and the funder's say Not read for this grant yet when the research has not read their current version", () => {
  const markup = html([10]);
  expect(item(markup, "Own unread")).toContain("Not read for this grant yet");
  expect(item(markup, "Funder unread")).toContain("Not read for this grant yet");
  expect(item(markup, "Own read")).not.toContain("Not read for this grant yet");
  expect(item(markup, "Own never fetched")).not.toContain("Not read for this grant yet");
});

test("before any research is built, no document says so", () => {
  expect(html(null)).not.toContain("Not read for this grant yet");
});

// Task 28a (T26 N-4): a document whose current version can never be read says why, the grant's own and the funder's alike, before research is
// built too, and never "Not read for this grant yet"
test("a document that can never be read says Cannot be read with its reason, not Not read for this grant yet", () => {
  const markup = (readVersionIds: number[] | null) => renderToStaticMarkup(createElement(SourcesRead, {
    sources: [source(5, "Own too large", false, 50, "it is longer than 400 pages or 1,500,000 characters"), source(6, "Funder store only", true, 60, "its licence lets us store it but not read it for research")],
    timeZone: "UTC",
    readVersionIds,
  }));
  for (const ids of [[10], null]) {
    expect(item(markup(ids), "Own too large")).toContain("Cannot be read: it is longer than 400 pages or 1,500,000 characters");
    expect(item(markup(ids), "Funder store only")).toContain("Cannot be read: its licence lets us store it but not read it for research");
    expect(markup(ids)).not.toContain("Not read for this grant yet");
  }
});
