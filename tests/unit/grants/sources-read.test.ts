// Phase 3 Task 26 fix round 1 (T24-d, ruling T26-b): once research is built, a document the research reads whose current version it has not
// read says "Not read for this grant yet": the funder's documents and the grant's own alike (a document added outside the grant record is
// counted but not read until its batch is queued). A document never fetched has no version to read and says Not fetched yet instead.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SourcesRead } from "@/components/grants/sources-read";
import type { ResearchSource } from "@/lib/grants/data";
import { LICENCE_WORDS } from "@/lib/grants/knowledge/words";

const source = (id: number, title: string, funderLevel: boolean, currentVersionId: number | null, cannotRead: string | null = null, agencyOwn = false, replacedBy: string | null = null): ResearchSource => ({
  id, title, versionLabel: null, docType: "notice", funderLevel, sourceUrl: `https://www.grants.gov/${id}.pdf`, licenceStatus: "public_domain_us_gov", licenceScope: null,
  reviewed: true, retrievedAt: currentVersionId ? "2026-11-03T15:00:00Z" : null, lastCheckedAt: null, lastCheckCode: null, dataOrigin: "live", citable: replacedBy ? null : "text", currentVersionId,
  cannotRead, agencyOwn, replacedBy,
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
    sources: [source(5, "Own too large", false, 50, "it is longer than 400 pages or 1,500,000 characters"), source(6, "Funder store only", true, 60, "its license lets us store it but not read it for research")],
    timeZone: "UTC",
    readVersionIds,
  }));
  for (const ids of [[10], null]) {
    expect(item(markup(ids), "Own too large")).toContain("Cannot be read: it is longer than 400 pages or 1,500,000 characters");
    expect(item(markup(ids), "Funder store only")).toContain("Cannot be read: its license lets us store it but not read it for research");
    expect(markup(ids)).not.toContain("Not read for this grant yet");
  }
});

// Task 28a fix round 1 (ruling T28a-a I-B): a document an agency added itself, on a public grant, is never read into the shared research. It
// says so in these words, never "Not read for this grant yet", the grant's own and the funder's alike, research built or not
test("an agency's own document on a public grant says shared research does not read it, and what to do instead", () => {
  const WORDS = "Your agency&#x27;s own document. Shared research does not read it. Add what it says as a statement by hand."; // as the markup escapes it
  const markup = (readVersionIds: number[] | null) => renderToStaticMarkup(createElement(SourcesRead, {
    sources: [source(7, "Own agency copy", false, 70, null, true), source(8, "Funder agency copy", true, 80, "its license lets us link to it only", true)],
    timeZone: "UTC",
    readVersionIds,
  }));
  for (const ids of [[10], null]) {
    expect(item(markup(ids), "Own agency copy")).toContain(WORDS);
    expect(item(markup(ids), "Funder agency copy")).toContain(WORDS);
    expect(markup(ids)).not.toContain("Not read for this grant yet");
    expect(markup(ids)).not.toContain("Cannot be read");
  }
});

// Task 28b: a document a newer one replaced says so in its row and never wears the chip of a document in force, research built or not
test("a replaced document says Replaced by its newer title, with the Replaced chip in place of its license", () => {
  const markup = (readVersionIds: number[] | null) => renderToStaticMarkup(createElement(SourcesRead, {
    sources: [source(9, "PAPPG 23-1", true, 90, null, false, "PAPPG 24-1"), source(10, "PAPPG 24-1", true, 100)],
    timeZone: "UTC",
    readVersionIds,
  }));
  // fix round 1 (ruling T28b-a I-3): research stops reading it once its successor is read, so its row says only that it was replaced,
  // never "Not read for this grant yet" ([100]: the research read the successor and not it)
  for (const ids of [[90, 100], [100], null]) {
    const old = item(markup(ids), "PAPPG 23-1");
    expect(old).not.toContain("Not read for this grant yet");
    expect(old).toContain("Replaced by PAPPG 24-1");
    expect(old).toContain(">Replaced<");
    expect(old).not.toContain(LICENCE_WORDS.public_domain_us_gov!.label);
    expect(item(markup(ids), "PAPPG 24-1")).not.toContain("Replaced");
    expect(item(markup(ids), "PAPPG 24-1")).toContain(LICENCE_WORDS.public_domain_us_gov!.label);
  }
  const unreadable = renderToStaticMarkup(createElement(SourcesRead, {
    sources: [source(11, "Old store only", true, 110, "its license lets us store it but not read it for research", true, "New guide")], timeZone: "UTC", readVersionIds: [],
  }));
  expect(item(unreadable, "Old store only")).toContain("Replaced by New guide");
  expect(item(unreadable, "Old store only")).not.toContain("Cannot be read");
  expect(item(unreadable, "Old store only")).not.toContain("Shared research does not read it");
});
