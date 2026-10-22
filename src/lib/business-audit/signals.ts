// Words on the pages read (spec §5.12, §5.14): the first page, in reading order, that holds any of the words as a whole word in any case,
// and a quote of at most 200 characters around it (spec §4.4). Text is folded first (modules.ts), so a fullwidth letter or a hidden
// character cannot hide a word. Pure.
import { fold } from "@/lib/proposals/modules";
import type { ParsedPage } from "./parse";

const QUOTE_MAX = 200;
const escape = (word: string) => fold(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");

export function findWords(pages: ParsedPage[], words: string[]): { url: string; quote: string } | null {
  if (words.length === 0) return null;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "iu");
  for (const page of pages) {
    const text = fold(page.text);
    const hit = pattern.exec(text);
    if (!hit) continue;
    const start = Math.max(0, Math.min(hit.index - 80, text.length - QUOTE_MAX));
    return { url: page.url, quote: text.slice(start, start + QUOTE_MAX).trim() };
  }
  return null;
}
