// Phase 3 Task 6 (spec §6.2): a document's pages become one normalized text, the text splits at its top-level headings into sections, and a
// section over SECTION_MAX_CHARS becomes overlapping windows. Pure: no network, no database. Offsets are always against the normalized text.
import { createHash } from "node:crypto";

export const FOLD_VERSION = 1;
export const SECTION_MAX_CHARS = 60_000; // [A] spec §6.3
export const WINDOW_CHARS = 30_000;
export const WINDOW_OVERLAP = 1_500;

export type SectionKind =
  | "eligibility" | "review_criteria" | "budget" | "application_contents" | "submission" | "program_description"
  | "award_information" | "reporting" | "reviewer_guidance" | "other";
export type Section = {
  section_no: number;
  heading: string;
  section_kind: SectionKind;
  char_start: number;
  char_end: number;
  page_from: number;
  page_to: number;
  section_hash: string;
};

/** Whitespace collapsed, trimmed, lower-cased: the one fold quote matching uses. A change to it bumps FOLD_VERSION. */
export const fold = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
export const sha256Hex = (s: string): string => createHash("sha256").update(s).digest("hex");

/** NFC, straight quotes, no soft hyphens, whitespace runs to one space, pages joined by one space (a line-end hyphen is not joined). */
export function normalizeText(pages: readonly string[]): { text: string; pageStarts: number[] } {
  let text = "";
  const pageStarts: number[] = [];
  for (const page of pages) {
    const clean = page
      .normalize("NFC")
      .replace(/[‘’‚‛]/g, "'")
      .replace(/[“”„‟]/g, '"')
      .replace(/­/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (clean && text) text += " ";
    pageStarts.push(text.length);
    text += clean;
  }
  return { text, pageStarts };
}

// The heading-to-kind table, one per layout. `rank` orders the headings of a family (a heading is taken only after the one before it, which
// drops a cross-reference such as "see Section C." that sits after Section D). A CFR subpart has no fixed letters, so its kind is read from
// the title's words instead (`byTitle`).
type Entry = { kind: SectionKind; rank: number };
const NOFO_KINDS: SectionKind[] = ["program_description", "award_information", "eligibility", "application_contents", "review_criteria", "reporting", "other", "other"];
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const NIH_KINDS: SectionKind[] = ["program_description", "award_information", "eligibility", "application_contents", "review_criteria", "reporting", "other", "other"];
const TITLE_KINDS: [RegExp, SectionKind][] = [
  [/eligib/i, "eligibility"],
  [/review|evaluat|selection|criteria/i, "review_criteria"],
  [/budget|cost/i, "budget"],
  [/submi/i, "submission"],
  [/application/i, "application_contents"],
  [/award/i, "award_information"],
  [/report/i, "reporting"],
];
const SEP = String.raw`\s*[.:–—-]\s+(?=[A-Z])`; // "Section C. Eligibility", never "Section C for" or "Section C.1"
type Layout = { name: string; pattern: RegExp; entry: (m: RegExpExecArray, title: string) => Entry | null };
const LAYOUTS: Layout[] = [
  {
    name: "nofo_sections",
    pattern: new RegExp(String.raw`\bSection ([A-H])\b${SEP}`, "g"),
    entry: (m) => ({ kind: NOFO_KINDS["ABCDEFGH".indexOf(m[1]!)]!, rank: "ABCDEFGH".indexOf(m[1]!) }),
  },
  {
    name: "nih_sections",
    pattern: new RegExp(String.raw`\b(?:Part ([12])|Section (VIII|VII|VI|IV|V|III|II|I))\b${SEP}`, "g"),
    entry: (m) => (m[1] ? { kind: "other", rank: Number(m[1]) } : { kind: NIH_KINDS[ROMAN.indexOf(m[2]!)]!, rank: 10 + ROMAN.indexOf(m[2]!) }),
  },
  {
    name: "cfr_subparts",
    pattern: new RegExp(String.raw`\bSubpart ([A-Z])\b${SEP}`, "g"),
    entry: (m, title) => ({ kind: TITLE_KINDS.find(([re]) => re.test(title))?.[1] ?? "other", rank: m[1]!.charCodeAt(0) }),
  },
];

type Heading = { at: number; kind: SectionKind; heading: string };
function headingsOf(text: string, layout: Layout): Heading[] {
  const out: Heading[] = [];
  let last = -1;
  const matches = [...text.matchAll(layout.pattern)];
  for (const [i, m] of matches.entries()) {
    const title = text.slice(m.index, Math.min(m.index + 80, matches[i + 1]?.index ?? Infinity));
    const entry = layout.entry(m as RegExpExecArray, title);
    if (!entry || entry.rank <= last) continue;
    last = entry.rank;
    // shortcut: the heading's end is not marked in flat text, so it is the next 70 characters cut at a word; fine for a label
    out.push({ at: m.index, kind: entry.kind, heading: title.slice(0, 70).replace(/\s\S*$/, "") });
  }
  return out;
}

const pageOf = (pageStarts: readonly number[], at: number) => Math.max(1, pageStarts.findLastIndex((start) => start <= at) + 1);

/** Top-level headings only (the layout is the family whose heading comes first); text before the first heading joins the first section. */
export function split(text: string, pageStarts: readonly number[]): Section[] {
  const found = LAYOUTS.map((layout) => headingsOf(text, layout)).filter((h) => h.length > 0);
  const headings = found.sort((a, b) => a[0]!.at - b[0]!.at)[0] ?? [{ at: 0, kind: "other" as const, heading: "Document" }];
  const sections: Section[] = [];
  headings.forEach((h, i) => {
    const start = i === 0 ? 0 : h.at;
    const end = headings[i + 1]?.at ?? text.length;
    // a section over the ceiling becomes windows; the last one ends at the section's end, so every character is in some window
    for (let from = start; ; from += WINDOW_CHARS - WINDOW_OVERLAP) {
      const to = end - start > SECTION_MAX_CHARS ? Math.min(end, from + WINDOW_CHARS) : end;
      sections.push({
        section_no: sections.length + 1,
        heading: h.heading,
        section_kind: h.kind,
        char_start: from,
        char_end: to,
        page_from: pageOf(pageStarts, from),
        page_to: pageOf(pageStarts, Math.max(from, to - 1)),
        section_hash: sha256Hex(text.slice(from, to)),
      });
      if (to >= end) break;
    }
  });
  return sections;
}

const FIRST: SectionKind[] = ["eligibility", "review_criteria", "budget", "application_contents", "submission", "award_information"];
/** The kinds that decide a profile first, in that order, then the rest in document order. */
export function readingOrder(sections: readonly Section[]): Section[] {
  const rank = (s: Section) => (FIRST.includes(s.section_kind) ? FIRST.indexOf(s.section_kind) : FIRST.length);
  return sections.toSorted((a, b) => rank(a) - rank(b) || a.section_no - b.section_no);
}
