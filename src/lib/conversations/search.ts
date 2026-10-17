// The inbox search's snippet (Task R4a-3; GHL-PARITY E2): the matching message or note text under a row's preview, cut around the match,
// with the matching words marked. Pure: the list (a client component) and the tests use it. The parts are plain text that React escapes,
// never HTML.

export type Part = { text: string; mark: boolean };

const WORD = /[\p{L}\p{N}]+/gu;

/**
 * The search's words as conversation_list reads them (websearch_to_tsquery 'simple'): every word, quoted phrases included, but a "-word"
 * and "or"; the last word is a prefix when it has 3 or more characters and is not in a quoted phrase or a "-word". A search under 2
 * characters matches names only, so it marks nothing.
 */
export function searchTerms(q: string): { words: string[]; prefix: string | null } {
  const text = q.trim().replace(/\s+/g, " ");
  if (text.length < 2) return { words: [], prefix: null };
  const tokens = text.split(" ");
  const last = tokens.at(-1)!;
  const quotes = (text.match(/"/g) ?? []).length;
  const prefixed = last.length >= 3 && !/["()]|^-/.test(last) && last.toLowerCase() !== "or" && quotes % 2 === 0;
  const words = (prefixed ? tokens.slice(0, -1) : tokens)
    .filter((t) => !t.startsWith("-") && t.toLowerCase() !== "or")
    .flatMap((t) => t.toLowerCase().match(WORD) ?? []);
  const prefix = prefixed ? (last.toLowerCase().match(WORD) ?? []).at(-1) ?? null : null;
  return { words, prefix };
}

/** The text on one line, at most `max` characters around the first matching word (… where it is cut), with every matching word marked. */
export function snippetParts(text: string, q: string, max = 140): Part[] {
  const line = text.replace(/\s+/g, " ").trim();
  const { words, prefix } = searchTerms(q);
  const hits: [number, number][] = [];
  for (const m of line.matchAll(WORD)) {
    const w = m[0].toLowerCase();
    if (words.includes(w) || (prefix !== null && w.startsWith(prefix))) hits.push([m.index, m.index + m[0].length]);
  }
  const first = hits[0]?.[0] ?? 0;
  const start = line.length <= max ? 0 : Math.max(0, Math.min(first - Math.floor(max / 3), line.length - max));
  const end = Math.min(line.length, start + max);
  const parts: Part[] = [];
  let at = start;
  for (const [from, to] of hits) {
    if (to <= start || from >= end) continue;
    const a = Math.max(from, start);
    const b = Math.min(to, end);
    if (a > at) parts.push({ text: line.slice(at, a), mark: false });
    parts.push({ text: line.slice(a, b), mark: true });
    at = b;
  }
  if (at < end) parts.push({ text: line.slice(at, end), mark: false });
  if (start > 0) parts.unshift({ text: "…", mark: false });
  if (end < line.length) parts.push({ text: "…", mark: false });
  return parts;
}
