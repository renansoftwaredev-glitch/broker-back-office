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
    expect([SECTION_MAX_CHARS, WINDOW_CHARS, WINDOW_OVERLAP]).toEqual([20_000, 20_000, 1_500]);
    const text = `Section A. Program Description ${"word ".repeat(26_000)}`;
    const sections = split(text, [0]);
    expect(sections.map((s) => s.char_start)).toEqual([0, 18_500, 37_000, 55_500, 74_000, 92_500, 111_000]);
    expect(new Set(sections.map((s) => s.heading)).size).toBe(1);
    const covered = new Set<number>();
    for (const s of sections) for (let i = s.char_start; i < s.char_end; i++) covered.add(i);
    expect(covered.size).toBe(text.length);
    expect(sections.at(-1)!.char_end).toBe(text.length);
    expect(sections.every((s) => s.char_end - s.char_start <= WINDOW_CHARS)).toBe(true);
  });
  // FR-4 (L1, LIVE CHECK 15): the 43,534-character section whose extract ran out of output tokens is now read in windows that each fit the call
  it("reads a section over the limit in windows of at most 20,000 characters", () => {
    const heading = "Section A. Program Description ";
    const big = split(`${heading}${"x".repeat(43_534 - heading.length)}`, [0]);
    expect(big.map((s) => [s.char_start, s.char_end])).toEqual([[0, 20_000], [18_500, 38_500], [37_000, 43_534]]);
    expect(big.every((s) => s.char_end - s.char_start <= SECTION_MAX_CHARS)).toBe(true);
  });
});

describe("split on messy documents", () => {
  const real = NOFO.slice(NOFO.indexOf("Section A."));
  const kinds = (text: string) => split(text, [0]).map((s) => s.section_kind);
  const base = kinds(NOFO);
  it("a table of contents before the real headings changes nothing but the first section", () => {
    const text = `Contents Section A. Program Description 1 Section B. Federal Award Information 2 Section C. Eligibility Information 3 ${real}`;
    const sections = split(text, [0]);
    expect(sections).toHaveLength(8);
    expect(sections.map((s) => s.section_kind)).toEqual(base);
    expect(sections[0]!.char_start).toBe(0);
    expect(sections[0]!.heading.startsWith("Section A. Program Description")).toBe(true);
  });
  it("a cross-reference before and one after Section D change nothing", () => {
    const text = NOFO.replace("See Section C for", "see Section C. Eligibility for").replace("Section E.", "Applicants see Section C. Eligibility Information first. Section E.");
    const sections = split(text, [0]);
    expect(sections).toHaveLength(8);
    expect(sections.map((s) => s.section_kind)).toEqual(base);
    expect(sections[2]!.heading).toBe("Section C. Eligibility Information");
  });
  it("FR-3 (L10): a heading label is the section's title only, never the first words of its text, with no trailing punctuation", () => {
    expect(split(NOFO, [0]).map((s) => s.heading)).toEqual([
      "Section A. Program Description", "Section B. Federal Award Information", "Section C. Eligibility Information",
      "Section D. Application and Submission Information", "Section E. Application Review Information",
      "Section F. Federal Award Administration Information", "Section G. Federal Awarding Agency Contacts", "Section H. Other Information",
    ]);
    // a title the standard list does not hold: its run of capitalized words, a sentence's opening word left out, its full stop dropped
    expect(split("Section A. Rural Water Goals. Funds go far. Section B. Applicant Duties The applicant reports. Section C. Money", [0]).map((s) => s.heading))
      .toEqual(["Section A. Rural Water Goals", "Section B. Applicant Duties", "Section C. Money"]);
    expect(split("Subpart A — General x Subpart B — Eligibility y Subpart C — Review and Selection z", [0]).map((s) => s.heading))
      .toEqual(["Subpart A — General", "Subpart B — Eligibility", "Subpart C — Review and Selection"]);
  });
  it("one plain-text 'Section I. The applicant.' gives one Document section, and so does a pair", () => {
    for (const text of ["Intro. Section I. The applicant. Pays.", "Section I. The applicant. Section II. Then."]) {
      const sections = split(text, [0]);
      expect(sections).toHaveLength(1);
      expect(sections[0]!.heading).toBe("Document");
    }
  });
  it("keeps the whole heading label when nothing was cut", () => {
    expect(split("Section A. Program Description", [0])).toHaveLength(1);
    const text = "Section A. X Section B. Awards Section C. Eligibility";
    expect(split(text, [0])[0]!.heading).toBe("Section A. X");
  });
  it("cuts a heading label over 70 characters at the last whole word, never on a joining word", () => {
    const text = "Section A. Rural Description and Requirements for Applicants and Their Partners Statewide Section B. Awards Section C. Eligibility";
    expect(split(text, [0])[0]!.heading).toBe("Section A. Rural Description and Requirements for Applicants");
  });
  // FR-4 fix round 1 (M-2): a rest past a window of no more than the overlap joins that window, so no call reads 1,500 repeated characters for a few new ones
  it("keeps a section whole up to 20,000 characters plus the overlap, and never ends on a window of overlap only", () => {
    const head = "Section A. Program Description ";
    const spans = (n: number) => split(head + "a".repeat(n - head.length), [0]).map((s) => [s.char_start, s.char_end]);
    expect(spans(20_000)).toEqual([[0, 20_000]]);
    expect(spans(20_001)).toEqual([[0, 20_001]]);
    expect(spans(21_500)).toEqual([[0, 21_500]]);
    expect(spans(21_501)).toEqual([[0, 20_000], [18_500, 21_501]]);
    expect(spans(40_000)).toEqual([[0, 20_000], [18_500, 40_000]]);
    expect(spans(40_001)).toEqual([[0, 20_000], [18_500, 38_500], [37_000, 40_001]]);
  });
  it("reports pages by the last start at or before an offset when a page is empty", () => {
    expect(normalizeText(["a", "", "b"]).pageStarts).toEqual([0, 1, 2]);
    expect(normalizeText(["", "abc"]).pageStarts).toEqual([0, 0]);
    const [one] = split("abc", normalizeText(["", "abc"]).pageStarts);
    expect(one!.page_from).toBe(2); // an offset on an empty page's start belongs to the later page; a separator space may name the empty page (cosmetic)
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
