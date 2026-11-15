// Grant intelligence Task 22 (spec §4.4, §7.1, §9.8; R2): what a requirement review must cover. The funder's eligibility text sentence by
// sentence, each kept exactly as the funder wrote it, so the quote a rule or a "no requirement" carries is the funder's own words; and the
// official sources to read, in the order the screen lists them. Pure: the page and the save action derive both the same way, so the action
// can check that each sentence and source it is sent is the record's own.
import { eligibilityTooLong } from "./eligibility/types";
import { sourceText } from "./search";

// A list item's marker: a bullet or dash, "1." or "1)", "a)" or "(a)"
const BULLET = /^\s*(?:[•·▪◦‣●○■□*\-–—]|\(?\d{1,3}[.)]|\(?[a-z]\))\s+/;
// A sentence end: its marks and any closing quote or bracket, before a space and what starts a sentence
const END = /[.!?]+["'”’)\]]*(?=\s+["'“‘(\[]?[A-Z0-9])/g;
// Words a full stop shortens and that a capital or a number often follows inside a sentence ("Sec. 4", "e.g. 501(c)(3)"), and initials
// ("U.S."): neither ends a sentence. Shortcut: an initialism at a sentence's end joins it to the next; staff can still resolve both.
const SHORTENED = new Set(["e.g", "i.e", "no", "nos", "sec", "secs", "st", "dr", "mr", "mrs", "ms", "vs", "fig", "approx", "dept", "inc", "ltd", "co", "corp", "jr", "sr"]);
const shortened = (word: string) => {
  const w = word.replace(/^["'“‘(\[]+/, "").toLowerCase();
  return SHORTENED.has(w) || /^(?:[a-z]\.)*[a-z]$/.test(w);
};

/** The text's sentences and list items in order, each exactly as written (without a list item's marker or the space around it). */
export function eligibilitySentences(text: string): string[] {
  const out: string[] = [];
  const push = (s: string) => {
    if (s.trim()) out.push(s.trim());
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(BULLET, "");
    let start = 0;
    for (const m of line.matchAll(END)) {
      const word = line.slice(start, m.index).match(/\S+$/)?.[0] ?? "";
      if (m[0].startsWith(".") && shortened(word)) continue;
      push(line.slice(start, m.index + m[0].length));
      start = m.index + m[0].length;
    }
    push(line.slice(start));
  }
  return out;
}

export { ELIGIBILITY_MAX_CHARS, eligibilityTooLong } from "./eligibility/types";

/**
 * The record's eligibility text as its page shows it (the source's HTML as plain paragraphs), sentence by sentence; none for a text too long
 * to review here (the page says so, and the engine reads it as unresolved).
 */
export const reviewSentences = (eligibilityText: string | null | undefined): string[] =>
  eligibilityTooLong(eligibilityText) ? [] : eligibilitySentences(sourceText(eligibilityText).join("\n"));

export type ReviewSource = { url: string | null; name: string; link: string | null };

const https = (v: unknown): string | null => (typeof v === "string" && /^https:\/\/\S+$/.test(v) && URL.canParse(v) ? v : null);

/**
 * The official sources a review reads (spec §9.8): the record's page, each attachment, then the linked page, as the engine counts them
 * (check-service reviewSummary: by URL, a missing one also by name). `link` is set only for https; a source with no address keeps url null.
 */
export function reviewSources(r: { official_url: string; additional_info_url: string | null; attachments: unknown }): ReviewSource[] {
  const attachments = (Array.isArray(r.attachments) ? r.attachments : []).map((a, i): ReviewSource => {
    const item = (a !== null && typeof a === "object" && !Array.isArray(a) ? a : {}) as Record<string, unknown>;
    const url = typeof item.url === "string" && item.url.trim() ? item.url.trim() : null;
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : `Attachment ${i + 1}`;
    return { url, name, link: https(url) };
  });
  return [
    { url: r.official_url, name: "The grant's official page", link: https(r.official_url) },
    ...attachments,
    ...(r.additional_info_url ? [{ url: r.additional_info_url, name: "The linked eligibility page", link: https(r.additional_info_url) }] : []),
  ];
}
