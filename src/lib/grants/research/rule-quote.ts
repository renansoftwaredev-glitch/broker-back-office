// Phase 3 Task 16 (task-16-carries.md item 2; ruling T15-g): a funder's AI rule as a person pastes it. A stored section's text went through
// normalizeText when its document was read (straight quotes, no soft hyphens, one space for every whitespace run), so a quote copied from the
// PDF or the web page goes through it too before the writer checks it. The database decides (private.grant_ai_quote_in); quoteSection only
// picks which section of the document to cite.
import { fold, normalizeText } from "./split";

/** The pasted words as the stored text writes them: curly quotes straight, NBSP and line breaks one space, soft hyphens gone. */
export const pastedQuote = (text: string): string => normalizeText([text]).text;

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The first section whose text holds the quote, folded, with the text's edge or a character that is neither a letter nor a digit on each side
 * (the writer's own rule, so "acceptable uses" is not found in "Unacceptable uses"). Null when none does.
 */
export function quoteSection(sections: readonly { id: number; text: string }[], quote: string): number | null {
  const words = fold(pastedQuote(quote));
  if (!words) return null;
  const bounded = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped(words)}($|[^\\p{L}\\p{N}])`, "u");
  return sections.find((s) => bounded.test(fold(s.text)))?.id ?? null;
}
