// Phase 3 Task 6 (spec §6.2): a document's pages become one normalized text, the text splits at its top-level headings into sections, and a
// section over SECTION_MAX_CHARS becomes overlapping windows. Pure: no network, no database. Offsets are always against the normalized text.
import { createHash } from "node:crypto";

export const FOLD_VERSION = 1;
// FR-4 (L1, LIVE CHECK 15, measured 2026-11-23, spec §6.7): one extract call writes about 800 + 0.19 output tokens a character, so a
// 43,534-character section passed its 8,000 max tokens. The largest call is now 21,500 characters (a window and a rest of up to the
// overlap): about 4,900 tokens by that estimate, 35 s at the measured 140 tokens a second. FR-au (L1, 2026-11-24): a dense 20,160-character
// window passed 8,000 (it used all of them), so the extract cap is now 16,000
export const SECTION_MAX_CHARS = 20_000;
export const WINDOW_CHARS = SECTION_MAX_CHARS; // a window is never larger than the largest whole section, so every call fits the same limits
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

/** NFC, straight quotes, no soft hyphens: the one straightening the text and a model's quote both go through. */
export const straighten = (s: string): string =>
  s.normalize("NFC").replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"').replace(/­/g, "");

/** straighten, whitespace runs to one space, pages joined by one space (a line-end hyphen is not joined). */
export function normalizeText(pages: readonly string[]): { text: string; pageStarts: number[] } {
  let text = "";
  const pageStarts: number[] = [];
  for (const page of pages) {
    const clean = straighten(page).replace(/\s+/g, " ").trim();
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

// FR-3 (L10): flat text marks no heading's end, so the label is the designation ("Section G.") and the title only: a standard title of these
// layouts when the text opens with one, else the run of capitalized and joining words, stopped by a full stop, less a sentence's opening word.
const KNOWN_TITLES = [
  "Program Description", "Federal Award Information", "Eligibility Information", "Application and Submission Information", "Application Review Information",
  "Federal Award Administration Information", "Federal Awarding Agency Contact(s)", "Federal Awarding Agency Contacts", "Federal Awarding Agency Contact",
  "Other Information", "Funding Opportunity Description", "Award Information", "Award Administration Information", "Agency Contacts",
  "Overview Information", "Full Text of Announcement",
].sort((a, b) => b.length - a.length); // the longest first, so "Award Administration Information" is never cut to "Award"
const JOINING = new Set(["and", "of", "the", "for", "to", "or", "in", "on", "a", "an", "&", "with", "by"]);
const OPENERS = new Set(["The", "This", "These", "That", "Those", "A", "An", "Each", "All", "Any", "No", "Nothing", "We", "You", "It", "If", "In", "For", "Our", "Your"]);
const LABEL_MAX = 70;

function titleOf(rest: string): string {
  const known = KNOWN_TITLES.find((t) => rest.toLowerCase().startsWith(t.toLowerCase()) && /^(?:$|[\s.,:;])/.test(rest.slice(t.length)));
  if (known) return rest.slice(0, known.length);
  const run: string[] = [];
  for (const word of rest.split(" ")) {
    if (!/^[A-Z(]/.test(word) && !JOINING.has(word)) break;
    run.push(word);
    if (/[.:;]$/.test(word) && !/^(?:[A-Z]\.)+$/.test(word)) break; // "Goals." ends the title; "U.S." does not
  }
  while (run.length > 1 && (JOINING.has(run.at(-1)!) || OPENERS.has(run.at(-1)!))) run.pop();
  return run.join(" ");
}

/** "Section G. Federal Awarding Agency Contacts": the designation and the title, at most 70 characters, never ending on punctuation or a joining word. */
function labelOf(designation: string, rest: string): string {
  let label = `${designation}${titleOf(rest)}`.trim();
  if (label.length > LABEL_MAX) label = label.slice(0, LABEL_MAX).replace(/\s\S*$/, "");
  const words = label.split(" ");
  while (words.length > 2 && JOINING.has(words.at(-1)!)) words.pop();
  return words.join(" ").replace(/[\s.,:;–—-]+$/, "");
}

type Heading = { at: number; kind: SectionKind; heading: string };
const MATCH_CAP = 300; // shortcut: only the first 300 matches of a layout are weighed (the choice below is quadratic); a real document has under 50
const MIN_HEADINGS = 3; // a family counts only with 3 or more headings, so prose such as "Section I. The applicant." makes none

/**
 * The headings of one layout, chosen over the whole text: the chain of matches with strictly rising rank that has the most headings;
 * among equal chains the one whose smallest section is largest (a table of contents or a cross-reference makes tiny sections).
 * best[i][k] = (k = number of headings) the largest possible smallest section of a chain of k headings ending at match i.
 */
function headingsOf(text: string, layout: Layout): Heading[] {
  const all = [...text.matchAll(layout.pattern)].slice(0, MATCH_CAP);
  const picked = all.flatMap((m, i) => {
    const title = text.slice(m.index, Math.min(m.index + 80, all[i + 1]?.index ?? Infinity));
    const entry = layout.entry(m as RegExpExecArray, title);
    return entry ? [{ at: m.index, rank: entry.rank, kind: entry.kind, heading: labelOf(m[0], title.slice(m[0].length)) }] : [];
  });
  const best: number[][] = [];
  const from: number[][] = [];
  for (const [i, h] of picked.entries()) {
    best[i] = [-1, Infinity]; // a chain of 1 (index 1): the first section is cut from offset 0 anyway
    from[i] = [-1, -1];
    for (let j = 0; j < i; j++) {
      if (picked[j]!.rank >= h.rank) continue;
      for (let k = 1; k < best[j]!.length; k++) {
        const size = Math.min(best[j]![k]!, h.at - picked[j]!.at); // a chain of k + 1 headings ending at i
        if (size > (best[i]![k + 1] ?? -1)) {
          best[i]![k + 1] = size;
          from[i]![k + 1] = j;
        }
      }
    }
  }
  let end = -1, length = 0, score = -1;
  for (const [i, h] of picked.entries()) {
    for (let k = 1; k < best[i]!.length; k++) {
      const value = Math.min(best[i]![k]!, text.length - h.at);
      if (k > length || (k === length && value > score)) {
        end = i;
        length = k;
        score = value;
      }
    }
  }
  if (length < MIN_HEADINGS) return [];
  const chain: Heading[] = [];
  for (let i = end, k = length; i >= 0 && k >= 1; i = from[i]![k]!, k--) chain.unshift(picked[i]!);
  return chain;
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
    // a section over the ceiling becomes windows; the last one ends at the section's end, so every character is in some window, and a rest
    // of no more than the overlap joins the window before it (fix round 1, M-2: no call for an overlap and a few new characters)
    for (let from = start; ; from += WINDOW_CHARS - WINDOW_OVERLAP) {
      const to = end - start <= SECTION_MAX_CHARS || end - from <= WINDOW_CHARS + WINDOW_OVERLAP ? end : from + WINDOW_CHARS;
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
