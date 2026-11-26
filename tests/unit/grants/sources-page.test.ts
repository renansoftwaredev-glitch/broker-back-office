// Grant intelligence Task 24 (spec §5.3, §10, §11): the Sources page's pure parts. A source's state in words (a missing key wins over a
// state the last sync left; a source never synced is not called available), an error code in words, and this month's AI cost per customer
// (formatMoney of microcents, a cost under a cent never shown as $0.00).
import { describe, expect, it } from "vitest";
import { costByWorkspace, costWords, monthStart } from "@/lib/grants/costs";
import { errorWords, failureWords, groupFailures, needsAttention, skippedWords, type SourceRow, sourceStateView } from "@/lib/grants/sources";

const synced = { status: "available", reason: null, errorCode: null, lastAttemptAt: "2026-11-14T07:30:00Z", retrieval: "official_api" } as const;

// fix round 4 (review-fix3.md I-1), round 5 (review-fix4.md I-A, m-B): the listings whose id the last successful sync of SAM.gov or the portal could not read
describe("skippedWords", () => {
  it("says how many listings had no id the last successful run could read, and when it did not count them", () => {
    expect(skippedWords(0)).toBe("None: every listing it read had an id");
    expect(skippedWords(1)).toBe("1 listing with no id it could read, so a grant missing from it may still be listed");
    expect(skippedWords(1234)).toBe("1,234 listings with no id it could read, so a grant missing from it may still be listed");
    expect(skippedWords(null)).toBe("Not counted at the last sync");
  });
});

describe("sourceStateView", () => {
  it("a needed key that is not set: Unavailable: key not set, whatever the last sync left", () => {
    expect(sourceStateView(synced, { needsKey: true, keyPresent: false })).toEqual({ tone: "warning", words: "Unavailable: key not set" });
    expect(sourceStateView({ ...synced, status: "failing", errorCode: "http_401" }, { needsKey: true, keyPresent: false }).words).toBe("Unavailable: key not set");
  });

  it("available after a sync; not synced yet before the first", () => {
    expect(sourceStateView(synced, { needsKey: true, keyPresent: true })).toEqual({ tone: "success", words: "Available" });
    expect(sourceStateView({ ...synced, lastAttemptAt: null }, { needsKey: false, keyPresent: false })).toEqual({ tone: "neutral", words: "Not synced yet" });
  });

  it("failing: the sync's reason, else the error in words", () => {
    expect(sourceStateView({ ...synced, status: "failing", errorCode: "quota_exceeded" }, { needsKey: true, keyPresent: true }))
      .toEqual({ tone: "danger", words: "Failing: the daily call limit was reached" });
    expect(sourceStateView({ ...synced, status: "failing", errorCode: "too_many_pages", reason: "SAM.gov lists more than 3 pages of programs." }, { needsKey: true, keyPresent: true }).words)
      .toBe("Failing: SAM.gov lists more than 3 pages of programs.");
  });

  it("unavailable for want of a key that is set now: the next sync reads it", () => {
    expect(sourceStateView({ ...synced, status: "unavailable", reason: "Key not set" }, { needsKey: true, keyPresent: true }))
      .toEqual({ tone: "neutral", words: "Key set since the last sync: the next daily sync uses it" });
  });

  it("staff entry is never synced", () => {
    expect(sourceStateView({ ...synced, retrieval: "staff_entry", lastAttemptAt: null }, { needsKey: false, keyPresent: false }))
      .toEqual({ tone: "neutral", words: "Entered by staff: no sync" });
  });
});

// Phase 3 Task 3 fix round 1 (ruling T3-a): the header's "need attention" count leaves out the licensed database, a licence the owner may
// never buy (spec §22 Q6); the Federal Audit Clearinghouse with no key still counts, as SAM.gov with no key does
describe("needsAttention: the count", () => {
  const row = (key: string, o: Partial<SourceRow> & { needsKey?: boolean; keyPresent?: boolean } = {}) =>
    ({ ...synced, needsKey: false, keyPresent: false, ...o, key });
  // FR-3 fix round 1 (M-2): nor does the Federal Audit Clearinghouse, whose card says there is nothing to do until its connector is built
  it("warning and failing sources count; the licensed database and the Clearinghouse never do", () => {
    expect([
      row("grants_gov"),
      row("sam_listings", { needsKey: true }),
      row("fac", { status: "unavailable", reason: "Key not set", lastAttemptAt: null, needsKey: true }),
      row("licensed_database", { status: "unavailable", reason: "No license", lastAttemptAt: null, retrieval: "licensed_feed" }),
      row("nih_reporter", { status: "failing", errorCode: "http_500" }),
      row("usaspending", { lastAttemptAt: null }),
    ].filter(needsAttention).map((r) => r.key)).toEqual(["sam_listings", "nih_reporter"]);
    expect(needsAttention(row("fac", { status: "unavailable", reason: "Key not set", lastAttemptAt: null, needsKey: true }))).toBe(false);
    expect(needsAttention(row("licensed_database", { status: "unavailable", reason: "No license", lastAttemptAt: null, retrieval: "licensed_feed" }))).toBe(false);
  });
});

describe("errorWords", () => {
  it.each([
    ["http_401", "the source refused the key"],
    ["http_403", "the source refused the key"],
    ["http_503", "the source had a server error"],
    ["quota_exceeded", "the daily call limit was reached"],
    ["too_many_pages", "the source lists more pages than the daily sync reads"],
    ["shape", "the source's answer changed shape"],
    ["timeout", "the source did not answer in time"],
    ["network", "the source could not be reached"],
    ["lock_expired", "the job ran out of time"],
    ["DB_57014", "an error"],
  ])("%s: %s", (code, words) => {
    expect(errorWords(code)).toBe(words);
  });
});

describe("groupFailures", () => {
  it("one line per kind, code and owner, in the order of the newest; the newest's time and tries", () => {
    const job = (kind: string, code: string | null, at: string, client_job = false, attempts = 6) => ({ kind, last_error_code: code, finished_at: at, client_job, attempts });
    expect(groupFailures([
      job("sync_sam", "quota_exceeded", "2026-11-15T03:00:00Z", false, 1),
      job("fetch_detail", "http_500", "2026-11-15T02:00:00Z"),
      job("sync_sam", "quota_exceeded", "2026-11-14T03:00:00Z", false, 1),
      job("fetch_detail", "http_500", "2026-11-14T02:00:00Z", true),
      job("fetch_detail", "timeout", "2026-11-13T02:00:00Z"),
    ])).toEqual([
      { kind: "sync_sam", code: "quota_exceeded", clientJob: false, count: 2, lastAt: "2026-11-15T03:00:00Z", attempts: 1 },
      { kind: "fetch_detail", code: "http_500", clientJob: false, count: 1, lastAt: "2026-11-15T02:00:00Z", attempts: 6 },
      { kind: "fetch_detail", code: "http_500", clientJob: true, count: 1, lastAt: "2026-11-14T02:00:00Z", attempts: 6 },
      { kind: "fetch_detail", code: "timeout", clientJob: false, count: 1, lastAt: "2026-11-13T02:00:00Z", attempts: 6 },
    ]);
  });
});

describe("AI cost this month", () => {
  it("the month starts on the 1st at 00:00 UTC, as the AI use meter counts it", () => {
    expect(monthStart(new Date("2026-11-15T03:00:00Z")).toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(monthStart(new Date("2026-12-01T00:00:00Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("per workspace: runs and cost, the costliest first", () => {
    expect(costByWorkspace([
      { workspace_id: 1, cost_microcents: 1_000_000 },
      { workspace_id: 2, cost_microcents: 5_000_000 },
      { workspace_id: 1, cost_microcents: 500_000 },
      { workspace_id: 3, cost_microcents: 0 },
    ])).toEqual([
      { workspaceId: 2, runs: 1, microcents: 5_000_000 },
      { workspaceId: 1, runs: 2, microcents: 1_500_000 },
      { workspaceId: 3, runs: 1, microcents: 0 },
    ]);
  });

  it("in dollars through formatMoney; under a cent says so", () => {
    expect(costWords(1_234_000_000)).toBe("$12.34");
    expect(costWords(0)).toBe("$0.00");
    expect(costWords(400_000)).toBe("Under $0.01");
  });
});

// FR-3 (L35): the header names the sources it counts, so the count never reads as every card that shows Unavailable
describe("needsAttention", () => {
  const row = (key: string, o: Partial<SourceRow> & { needsKey?: boolean; keyPresent?: boolean } = {}) => ({ ...synced, needsKey: false, keyPresent: false, ...o, key });
  it("names the sources it counts", () => {
    const rows = [row("sam_listings", { needsKey: true }), row("licensed_database", { status: "unavailable", reason: "No license", retrieval: "licensed_feed" }), row("grants_gov")];
    expect(rows.filter(needsAttention).map((r) => r.key)).toEqual(["sam_listings"]);
  });
});

// FR-3 (L37): a failed job reads as what it was, why it failed in plain words, and what to do; never a bare code or "A grant job"
describe("failureWords", () => {
  it("names every job kind the queue runs", () => {
    for (const kind of ["sync_grants_gov", "sync_sam", "fetch_detail", "extract_document", "expire_facts", "recheck", "fetch_official_document", "extract_section",
      "infer_profile", "build_brief", "sync_awards", "sync_ca_portal", "watch_page"]) expect(failureWords(kind, null).job, kind).not.toBe("A grant job");
  });
  it("says each code in plain words, with the next step", () => {
    expect(failureWords("sync_sam", "too_many_pages")).toEqual({
      job: "SAM.gov sync", cause: "The source lists more pages than the daily sync reads.", next: "A SAM.gov role raises the number of pages read: see SAM.gov's setup above.",
    });
    expect(failureWords("sync_ca_portal", "too_many_pages").next)
      .toBe("The grants on the pages read are kept. Reading more pages is a change to the sync: contact support."); // never SAM.gov's words
    expect(failureWords("sync_sam", "quota_exceeded").next).toBe("Nothing to do: the next daily sync tries again.");
    for (const kind of ["sync_sam", "sync_ca_portal"]) // review of fix round 7 (m-A): a changed total or an empty portal page is read again within the hour
      expect(failureWords(kind, "shape").next).toBe("Nothing to do: it is read again within the hour or at the next daily sync.");
    expect(failureWords("sync_grants_gov", "shape").next).toBe("Nothing to do: the next daily sync tries again.");
    expect(failureWords("sync_awards", "source_not_approved")).toMatchObject({
      cause: "The source's terms are not approved yet.", next: "The platform owner approves its terms on its card above. Nothing is read from it until then.",
    });
    expect(failureWords("fetch_official_document", "http_500")).toEqual({
      job: "Official document fetch", cause: "The source had a server error.",
      next: "Open the grant's Funder research page to check its documents, and add what a document says by hand from the official page.",
    });
    expect(failureWords("extract_section", "timeout").next).toBe("Open the grant's Funder research page to try again, or add the items by hand.");
    expect(failureWords("infer_profile", "lock_expired").next).toBe("Open the grant's Funder research page to start it again.");
    expect(failureWords("sync_grants_gov", "network").next).toBe("Nothing to do: the next daily sync tries again.");
    expect(failureWords("recheck", "test_set_aside")).toMatchObject({ cause: "A test run set it aside.", next: "Nothing to do: it was test data." });
    expect(failureWords("build_brief", "something_new")).toMatchObject({ cause: "It stopped on an error with no plain words yet.", next: "Build the brief again on its Strategy page. If it keeps failing, contact support." });
  });
  // fix round 7 (review-fix6.md m-1): a run whose listings match none of the stored records waits for the platform team, never for the next daily sync
  it("a run whose ids changed: the platform team checks the reader, on SAM.gov and the portal alike", () => {
    for (const kind of ["sync_sam", "sync_ca_portal"]) {
      expect(failureWords(kind, "ids_changed"), kind).toEqual({ job: kind === "sync_sam" ? "SAM.gov sync" : "California Grants Portal sync",
        cause: "The source's listings match none of its stored records.", next: "Ask the platform team to check this source's reader." });
    }
    expect(errorWords("ids_changed")).toBe("the source's listings match none of its stored records");
  });
});
