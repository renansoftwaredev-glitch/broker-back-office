// Task AIO-1 Part B (B16): a quote an AI summary or report shows must appear word for word in its source text; one that does not is
// dropped, never shown. Pure: the call summary (step.ts), the business audit's answer excerpts and the statement reader's payees use it.
// "Word for word" reads past case, runs of white space, curly quote marks and dashes, and the quote's own leading and trailing punctuation;
// it never matches part of a word.

const fold = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
const ENDS = /^[\s"'.,!?;:()[\]-]+|[\s"'.,!?;:()[\]-]+$/g;
const WORD = /[\p{L}\p{N}]/u;

/** Whether `source` holds `quote` word for word (see above); an empty quote is none. */
export function quoteFound(quote: string, source: string): boolean {
  const q = fold(quote).replace(ENDS, "");
  if (!q) return false;
  const s = fold(source);
  for (let at = s.indexOf(q); at !== -1; at = s.indexOf(q, at + 1)) {
    const before = s[at - 1] ?? " ";
    const after = s[at + q.length] ?? " ";
    if (!(WORD.test(q[0]!) && WORD.test(before)) && !(WORD.test(q.at(-1)!) && WORD.test(after))) return true;
  }
  return false;
}

/** `text` with every quote in double quote marks ("..." or “...”) that `source` does not hold word for word taken out, and the spacing
 *  around it tidied. A text with no quote comes back as it was. */
export function verifiedQuotes(text: string, source: string): string {
  let dropped = false;
  const kept = text.replace(/"([^"\n]{1,500})"|“([^”\n]{1,500})”/g, (whole, straight: string | undefined, curly: string | undefined) => {
    if (quoteFound(straight ?? curly ?? "", source)) return whole;
    dropped = true;
    return "";
  });
  return dropped ? kept.replace(/\s{2,}/g, " ").replace(/\s+([.,!?;:])/g, "$1").trim() : text;
}
