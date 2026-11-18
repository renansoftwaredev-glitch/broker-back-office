// Phase 3 Task 16 (task-16-carries.md item 2; ruling T15-g): a funder's AI rule as a person pastes it. A stored section's text went through
// normalizeText when its document was read (straight quotes, no soft hyphens, one space for every whitespace run), so a quote copied from the
// PDF or the web page goes through it too before the writer checks it. The database decides (private.grant_ai_quote_in); quoteSection only
// picks which section of the document to cite.
import { type LicenceFields, licenceAllows } from "../knowledge/licence";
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

/**
 * What an AI rule may cite a document for, as private.grant_ai_rule_cite takes it (fix round 1, M1): nothing when it is replaced, revoked,
 * excluded, a sample or reported; a link-only document by a quote its recorder confirms; any other only once its text is stored and its
 * licence allows quoting today (licenceAllows, the rule the writer applies: carry 5). A word limit leaves it citable: the person quotes less.
 */
export function citableAs(
  i: LicenceFields & { superseded_by: number | null; doc_type: string; evidence_label: string; text_stored: boolean },
  today: string,
): "text" | "link_only" | null {
  if (i.superseded_by !== null || i.revoked_at !== null || i.licence_status === "excluded" || i.doc_type === "sample_application" || i.evidence_label === "reported") return null;
  if (i.licence_status === "link_only") return "link_only";
  return i.text_stored && licenceAllows(i, "quote", today) ? "text" : null;
}
