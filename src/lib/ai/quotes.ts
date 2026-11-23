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
// fix round 2 (both re-reviews' F1): the words read of one line, so a crafted page cannot make the check slow
const LINE_WORDS_MAX = 300;
// fix round 2 (correctness F2): a one-word name (FUNDBOX, KABBAGE) needs this many letters, and is none of the words any payment line holds
const ONE_WORD_LETTERS = 5;
const GENERIC = new Set(
  ("capital funding advance advances payment payments transfer transfers lending lender loans credit debit merchant business finance financial " +
    "financing deposit deposits withdrawal online mobile electronic check checks service services servicing group holdings partners company " +
    "account banking recurring purchase autopay billpay payroll transaction external preauthorized funds money weekly daily")
    .split(" "),
);

/** A name read off a printed line (a statement's payee): every word of `quote`, in order, on one line of `source` or on a line joined with
 *  the next (a description that wraps, fix round 1 I1); between two of them at most BETWEEN_MAX words with a letter, and any number (the
 *  reader leaves out reference and ID numbers: "NORTHWIND MERCHANT CASH ADVANCE ID 4455667788" holds "NORTHWIND MERCHANT CASH ADVANCE
 *  4455667788"), but none is reworded, added or taken from elsewhere. A one-word name is one of ONE_WORD_LETTERS letters or more that is a
 *  whole word of a line and not GENERIC ("CAPITAL", "ACH" are none). At most LINE_WORDS_MAX words of a line are read, and each (word of the
 *  line, word of the name) pair is settled once and remembered (fix round 2), so a line costs its words times the name's, a few ms. */
export function wordsInOrder(quote: string, source: string): boolean {
  const words = (text: string) => (fold(text).match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, LINE_WORDS_MAX);
  const wanted = words(quote);
  const lines = source.split("\n");
  if (wanted.length === 1) {
    const only = wanted[0]!;
    return (only.match(/\p{L}/gu)?.length ?? 0) >= ONE_WORD_LETTERS && !GENERIC.has(only) && lines.some((line) => words(line).includes(only));
  }
  if (wanted.length === 0) return false;
  const holds = (line: string[]) => {
    const n = line.length;
    // the first word with a letter at k or after (n when none)
    const lettered = new Array<number>(n + 2).fill(n);
    for (let k = n - 1; k >= 0; k--) lettered[k] = HAS_LETTER.test(line[k]!) ? k : lettered[k + 1]!;
    // the last place the next word of the name may sit after `at`: at most BETWEEN_MAX words with a letter between, so up to the next one
    const reach = (at: number) => {
      let k = at;
      for (let seen = 0; seen <= BETWEEN_MAX; seen++) {
        k = lettered[k + 1]!;
        if (k >= n) return n - 1;
      }
      return k;
    };
    // each (word of the line, word of the name) pair is settled once, from the name's last word back: next[k] is the first place at k or
    // after where name word i + 1 sits with the rest of the name after it (n when none), so a line is read name-length times, never more
    let next = new Array<number>(n + 1).fill(n);
    for (let i = wanted.length - 1; i >= 0; i--) {
      const here = new Array<number>(n + 1).fill(n);
      for (let at = n - 1; at >= 0; at--) here[at] = line[at] === wanted[i] && (i === wanted.length - 1 || next[at + 1]! <= reach(at)) ? at : here[at + 1]!;
      next = here;
    }
    return next[0]! < n;
  };
  return lines.some((line, i) => holds(words(line)) || (i + 1 < lines.length && holds(words(`${line} ${lines[i + 1]}`))));
}
