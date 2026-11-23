import { describe, expect, it } from "vitest";
import { CHECK_WORDS, cannotReadReason, checkWords, DOC_TYPE_WORDS, fetchedLead, fetchReason, headlineParts, isFetchFailure, LICENCE_WORDS, SECTION_KIND_WORDS } from "@/lib/grants/knowledge/words";

// Phase 3 Task 8 (ruling T7-h): one table of a document check's code to words, CHECK_WORDS. "Could not re-check on <date>" only for a fetch
// that failed once a version exists, "Could not fetch on <date>" before one does (fix round 1, M-5); blocked_terms, save_failed and the parse
// codes have their own words.
const DAY = "Nov 16, 2026";

describe("checkWords", () => {
  // every code fetchOfficial (src/lib/grants/knowledge/fetch.ts) returns with status failed or too_large
  const FETCH_FAILED = ["not_https", "bad_url", "port_not_allowed", "host_not_allowed", "redirect_not_allowed", "too_many_redirects", "private_address",
    "unreachable", "network", "timeout", "tls_error", "too_large", "http_404", "http_403", "http_500", "http_503", "http_418"];

  it.each(FETCH_FAILED)("%s is a failed fetch: Could not re-check on the day, or Could not fetch before a version exists, with why", (code) => {
    expect(isFetchFailure(code)).toBe(true);
    expect(checkWords(code, DAY, true)).toMatch(/^Could not re-check on Nov 16, 2026 \(.+\)$/);
    expect(checkWords(code, DAY, false)).toMatch(/^Could not fetch on Nov 16, 2026 \(.+\)$/);
  });

  it("CHECK_WORDS is the one table: every named fetch failure is in it, marked as one", () => {
    for (const code of FETCH_FAILED.filter((c) => !/^http_(418|5)/.test(c))) expect(CHECK_WORDS[code]?.[0], code).toBe(true);
    for (const code of ["blocked_terms", "save_failed", "no_text", "source_not_approved"]) expect(CHECK_WORDS[code]?.[0], code).toBe(false);
  });

  it("says why in words", () => {
    expect(checkWords("http_404", DAY, true)).toBe("Could not re-check on Nov 16, 2026 (the page was not found)");
    expect(checkWords("http_502", DAY, true)).toBe("Could not re-check on Nov 16, 2026 (the site had a server error)");
    expect(checkWords("tls_error", DAY, false)).toBe("Could not fetch on Nov 16, 2026 (the site's security certificate was refused)");
    expect(checkWords("host_not_allowed", DAY, true)).toBe("Could not re-check on Nov 16, 2026 (its site is not a government site or an approved source)");
    // Gate 3A M-7: a redirect to another site is refused, and the person is told to check the page by hand
    expect(checkWords("redirect_not_allowed", DAY, false)).toBe("Could not fetch on Nov 16, 2026 (the page sent us to another site. Check it by hand)");
  });

  it("blocked_terms, save_failed and the parse codes are not failed fetches", () => {
    for (const code of ["blocked_terms", "save_failed", "no_text", "too_many_pages", "too_many_chars", "unsupported_type", "pdf_locked", "pdf_invalid",
      "pdf_unreadable", "pdf_scanner", "parse_crashed", "parse_timeout", "docx_zip", "docx_macro", "source_not_approved"]) {
      expect(isFetchFailure(code), code).toBe(false);
      expect(checkWords(code, DAY, true), code).not.toMatch(/Could not/);
    }
    expect(checkWords("blocked_terms", DAY, false)).toBe("Not fetched: this site's terms allow manual use only (Nov 16, 2026)");
    // FR-2 L-2: a scheduled fetch of a path the site's robots file refuses
    expect([isFetchFailure("blocked_robots"), checkWords("blocked_robots", DAY, true)])
      .toEqual([false, "Not fetched: this site's robots file does not allow automated reads. Check it by hand (Nov 16, 2026)"]);
    expect(checkWords("no_text", DAY, true)).toBe("Fetched, but no readable text (Nov 16, 2026)");
    expect(checkWords("docx_macro", DAY, true)).toBe("Fetched, but the file could not be read (Nov 16, 2026)");
    expect(checkWords("save_failed", DAY, true)).toBe("Fetched, but it could not be saved. It is tried again shortly (Nov 16, 2026)");
  });

  it("a good check needs no line; an unknown code is shown as it is", () => {
    for (const code of [null, "ok", "not_modified"]) expect(checkWords(code, DAY, true)).toBeNull();
    expect(checkWords("something_new", DAY, true)).toBe("Last checked on Nov 16, 2026 (something_new)");
  });
});

// Task 26 carry 9 (T18a): a document with no version whose check says why reads that alone, never "Not fetched yet · Not fetched: …"
describe("fetchedLead", () => {
  it("is the retrieval day once a version exists, whatever the last check says", () => {
    expect(fetchedLead(DAY, null)).toBe("Retrieved Nov 16, 2026");
    expect(fetchedLead(DAY, checkWords("http_404", DAY, true))).toBe("Retrieved Nov 16, 2026");
  });
  it("is Not fetched yet with no version, and nothing when the check line already says Not fetched and why", () => {
    expect(fetchedLead(null, null)).toBe("Not fetched yet");
    expect(fetchedLead(null, checkWords("http_404", DAY, false))).toBe("Not fetched yet");
    for (const code of ["source_not_approved", "blocked_terms"]) expect(fetchedLead(null, checkWords(code, DAY, false)), code).toBeNull();
  });
});

// Task 26 (spec §16.2): "Could not read <title> (<reason>). Open the official page and add what it says by hand."
describe("fetchReason", () => {
  it("is a failed fetch's reason, any other check's words in lower case, or an unreadable file", () => {
    expect(fetchReason("http_404")).toBe("the page was not found");
    expect(fetchReason("http_502")).toBe("the site had a server error");
    expect(fetchReason("blocked_terms")).toBe("this site's terms allow manual use only");
    expect(fetchReason("no_text")).toBe("fetched, but no readable text");
    expect(fetchReason("pdf_invalid")).toBe("the file could not be read");
  });
});

describe("the word tables", () => {
  it("name every licence status, document type and section kind of the knowledge tables", () => {
    expect(Object.keys(LICENCE_WORDS).sort()).toEqual(["agency_owned", "excluded", "licensed", "link_only", "open_licence", "permission_on_file", "public_domain_us_gov"]);
    expect(Object.keys(DOC_TYPE_WORDS).sort()).toEqual(["application_guide", "award_list", "faq", "form_instructions", "guidance_page", "nofo", "notice", "other",
      "playbook", "policy_guide", "program_page", "regulation", "reviewer_guidance", "rubric", "sample_application"]);
    expect(Object.keys(SECTION_KIND_WORDS).sort()).toEqual(["application_contents", "award_information", "budget", "eligibility", "other", "program_description",
      "reporting", "review_criteria", "reviewer_guidance", "submission"]);
  });

  it("name no vendor and promise nothing", () => {
    const text = JSON.stringify([LICENCE_WORDS, DOC_TYPE_WORDS, SECTION_KIND_WORDS]);
    for (const banned of ["Anthropic", "Claude", "OpenAI", "guarantee", "winning", "chance"]) expect(text).not.toContain(banned);
  });
});

describe("headlineParts", () => {
  it("marks each matched word and keeps the rest as it is", () => {
    expect(headlineParts("\u0002Cost\u0003 \u0002sharing\u0003 is not required.")).toEqual([
      { text: "Cost", match: true }, { text: " ", match: false }, { text: "sharing", match: true }, { text: " is not required.", match: false },
    ]);
  });
  it("drops markers out of pairs, and a headline with none is one run", () => {
    expect(headlineParts("plain words")).toEqual([{ text: "plain words", match: false }]);
    expect(headlineParts("a \u0003b \u0002c")).toEqual([{ text: "a b ", match: false }, { text: "c", match: false }]);
  });
});

// Task 28a (T26 N-4): a document whose current version can never be read for research says why ("Cannot be read: <reason>" on the Funder
// research page), never "Not read for this grant yet": the reasons are versionContext's, so the page and the worker agree.
describe("cannotReadReason", () => {
  const TODAY = "2026-11-19";
  const item = (over: Record<string, unknown> = {}) => ({ licence_status: "public_domain_us_gov", licence_scope: null, licence_expires_on: null, revoked_at: null, doc_type: "nofo", ...over });
  const read = { text_status: "read", text_stored: true };

  it("is null for a version the research can read, and for one still being fetched", () => {
    expect(cannotReadReason(item(), read, TODAY)).toBeNull();
    expect(cannotReadReason(item(), { text_status: "pending", text_stored: false }, TODAY)).toBeNull();
  });
  it("names a link-only licence", () => {
    expect(cannotReadReason(item({ licence_status: "link_only" }), read, TODAY)).toBe("its licence lets us link to it only");
    expect(cannotReadReason(item({ licence_status: "open_licence", licence_scope: [] }), read, TODAY)).toBe("its licence lets us link to it only");
    expect(cannotReadReason(item({ licence_status: "excluded" }), read, TODAY)).toBe("it is excluded from research");
  });
  it("names a licence that lets us store it but not read it for research", () => {
    expect(cannotReadReason(item({ licence_status: "licensed", licence_scope: ["store", "quote"] }), read, TODAY)).toBe("its licence lets us store it but not read it for research");
  });
  it("names a licence or permission that has ended", () => {
    expect(cannotReadReason(item({ licence_status: "licensed", licence_scope: ["store", "model_processing"], licence_expires_on: "2026-11-18" }), read, TODAY)).toBe("its licence or permission has ended");
    expect(cannotReadReason(item({ revoked_at: "2026-11-01T00:00:00Z" }), read, TODAY)).toBe("its licence or permission has ended");
  });
  it("names a file with no text, one too large, and one that could not be read", () => {
    expect(cannotReadReason(item(), { text_status: "no_text", text_stored: false }, TODAY)).toBe("no readable text was found in it");
    expect(cannotReadReason(item(), { text_status: "too_large", text_stored: false }, TODAY)).toBe("it is longer than 400 pages or 1,500,000 characters");
    expect(cannotReadReason(item(), { text_status: "failed", text_stored: false }, TODAY)).toBe("the file could not be read");
  });
});
