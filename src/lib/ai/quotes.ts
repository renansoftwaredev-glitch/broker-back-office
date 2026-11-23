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

// At most this many words with a letter may sit between two words of a name (fix round 1, security L3): numbers never count, since the
// reader leaves out reference and ID numbers and a wrapped description has the amounts between its two halves
const BETWEEN_MAX = 1;
const HAS_LETTER = /\p{L}/u;

/** A name read off a printed line (a statement's payee): every word of `quote`, in order, on one line of `source` or on a line joined with
 *  the next (a description that wraps, fix round 1 I1); between two of them at most BETWEEN_MAX words with a letter, and any number (the
 *  reader leaves out reference and ID numbers: "NORTHWIND MERCHANT CASH ADVANCE ID 4455667788" holds "NORTHWIND MERCHANT CASH ADVANCE
 *  4455667788"), but none is reworded, added or taken from elsewhere. A name of fewer than two words ("CAPITAL", "ACH") is none. */
export function wordsInOrder(quote: string, source: string): boolean {
  const words = (text: string) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  const wanted = words(quote);
  if (wanted.length < 2) return false;
  // whether wanted[i + 1..] follow line[at] (where wanted[i] is), each within the words allowed between
  const follows = (line: string[], at: number, i: number): boolean => {
    if (i === wanted.length - 1) return true;
    let between = 0;
    for (let j = at + 1; j < line.length; j++) {
      if (line[j] === wanted[i + 1] && follows(line, j, i + 1)) return true;
      if (HAS_LETTER.test(line[j]!) && ++between > BETWEEN_MAX) return false;
    }
    return false;
  };
  const holds = (line: string[]) => line.some((word, at) => word === wanted[0] && follows(line, at, 0));
  const lines = source.split("\n");
  return lines.some((line, i) => holds(words(line)) || (i + 1 < lines.length && holds(words(`${line} ${lines[i + 1]}`))));
}
