// Phase 3 Task 6 (spec §6.2): text normalization, folding, the top-level section split and its reading order. Pure; no worker, no network.
import { describe, expect, it } from "vitest";
import { fold, FOLD_VERSION, normalizeText, readingOrder, SECTION_MAX_CHARS, sha256Hex, split, WINDOW_CHARS, WINDOW_OVERLAP } from "@/lib/grants/research/split";

const NOFO = [
  "Notice of Funding Opportunity. See Section C for who may apply.",
  "Section A. Program Description The program funds rural water projects. A.1 Purpose Clean water. A.2 Goals More taps.",
  "Section B. Federal Award Information Awards run up to $500,000. B.1 Cost sharing is not required.",
  "Section C. Eligibility Information Counties and tribes may apply. C.1 Eligible applicants. 2.3 Other.",
  "Section D. Application and Submission Information Send the narrative and budget through Grants.gov.",
  "Section E. Application Review Information Criteria are scored out of 100 points.",
  "Section F. Federal Award Administration Information Quarterly reports are due.",
  "Section G. Federal Awarding Agency Contacts Write to the program office.",
  "Section H. Other Information Nothing more.",
].join(" ");

describe("normalizeText", () => {
  it("straightens quotes, drops soft hyphens, collapses whitespace and joins pages with one space", () => {
    const out = normalizeText(["A “quote”­ here", "next  page"]);
    expect(out.text).toBe('A "quote" here next page');
    expect(out.pageStarts).toEqual([0, 'A "quote" here'.length + 1]);
  });
  it("does not join a word broken by a hyphen at a line end", () => {
    expect(normalizeText(["inter-", "national"]).text).toBe("inter- national");
  });
  it("composes to NFC", () => {
    expect(normalizeText(["é"]).text).toBe("é");
  });
});

describe("fold", () => {
  it("collapses whitespace, trims and lower-cases", () => {
    expect(fold("  Two\n WORDS ")).toBe("two words");
    expect(FOLD_VERSION).toBe(1);
  });
});

describe("split", () => {
  it("gives 8 sections for Section A to H with the layout's kinds, and sub-headings start none", () => {
    const sections = split(NOFO, [0]);
    expect(sections).toHaveLength(8);
    expect(sections.map((s) => s.section_kind)).toEqual([
      "program_description", "award_information", "eligibility", "application_contents", "review_criteria", "reporting", "other", "other",
    ]);
    expect(sections.map((s) => s.section_no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(sections[0]!.char_start).toBe(0); // the front matter is not lost
    expect(sections.at(-1)!.char_end).toBe(NOFO.length);
    expect(sections[2]!.heading.startsWith("Section C. Eligibility")).toBe(true);
  });
  it("changing one paragraph changes exactly one section_hash", () => {
    const before = split(NOFO, [0]);
    const after = split(NOFO.replace("Counties and tribes", "Counties only"), [0]);
    expect(after.filter((s, i) => s.section_hash !== before[i]!.section_hash)).toHaveLength(1);
  });
  it("reads NIH Part and Section I to VIII", () => {
    const text = "Part 1. Overview Information x Part 2. Full Text Section I. Funding Opportunity Description a Section III. Eligibility Information b Section V. Application Review Information c";
    expect(split(text, [0]).map((s) => s.section_kind)).toEqual(["other", "other", "program_description", "eligibility", "review_criteria"]);
  });
  it("reads CFR subparts by their titles", () => {
    const text = "Subpart A — General x Subpart B — Eligibility y Subpart C — Review and Selection z";
    expect(split(text, [0]).map((s) => s.section_kind)).toEqual(["other", "eligibility", "review_criteria"]);
  });
  it("keeps a text with no heading as one section", () => {
    expect(split("just words", [0])).toHaveLength(1);
  });
  it("gives each section its pages", () => {
    const text = `${"x".repeat(50)} Section A. Program Description ${"y".repeat(50)}`;
    const [one] = split(text, [0, 40, 100]);
    expect([one!.page_from, one!.page_to]).toEqual([1, 3]);
  });
  it("windows a 130,000-character section, losing nothing", () => {
    expect([SECTION_MAX_CHARS, WINDOW_CHARS, WINDOW_OVERLAP]).toEqual([60_000, 30_000, 1_500]);
    const text = `Section A. Program Description ${"word ".repeat(26_000)}`;
    const sections = split(text, [0]);
    expect(sections.map((s) => s.char_start)).toEqual([0, 28_500, 57_000, 85_500, 114_000]);
    expect(new Set(sections.map((s) => s.heading)).size).toBe(1);
    const covered = new Set<number>();
    for (const s of sections) for (let i = s.char_start; i < s.char_end; i++) covered.add(i);
    expect(covered.size).toBe(text.length);
    expect(sections.at(-1)!.char_end).toBe(text.length);
    expect(sections.every((s) => s.char_end - s.char_start <= WINDOW_CHARS)).toBe(true);
  });
});

describe("readingOrder", () => {
  it("puts eligibility before program_description, then the rest in document order", () => {
    const sections = split(NOFO, [0]);
    expect(sections[0]!.section_kind).toBe("program_description");
    expect(readingOrder(sections).map((s) => s.section_kind)).toEqual([
      "eligibility", "review_criteria", "application_contents", "award_information", "program_description", "reporting", "other", "other",
    ]);
  });
});

describe("sha256Hex", () => {
  it("is the hex sha-256", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
