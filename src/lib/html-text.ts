// HTML to text in linear time (QF-3 SI1): an inbound email (src/lib/connectors/resend/inbound.ts), an outreach reply
// (src/lib/outreach/replies/bounce.ts) and a business's website for the A2P review (src/lib/connectors/twilio/a2p.ts). Anyone can send
// the first two, so no step may take time with the square of the input, as `<[^>]*>` and `<(script|…)[\s\S]*?</\1>` did on many "<" or
// many "<script" (256 KB took 18 to 37 seconds). Pure; no Node imports.

const MAX_HTML = 262_144; // [A] 256 KB: past it the rest is dropped before any pattern runs (the kept text is cut to 4,000 characters)
const EMAIL_BLOCKS = ["script", "style", "head"] as const;
const BLOCK_END = /<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi;
const TAG = /<[^<>]*>/g; // a "<" never scans past the next "<", so each character is looked at a bounded number of times
const ENTITY = /&(nbsp|amp|lt|gt|quot|#39|apos|rsquo|lsquo|ldquo|rdquo);/gi;
const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"',
};
const WORD = /[a-z0-9_]/;

// Each <name …>…</name> block of `names` (any case; <header> is not <head>) replaced by `gap`, in one forward pass: every search starts
// where the last one ended. An unclosed block drops the rest, as a browser hides it.
function dropBlocks(html: string, names: readonly string[], gap: string): string {
  // ASCII only (fix round 1, I3): a full toLowerCase turns U+0130 into two code units and shifts every later index; tag names are ASCII
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  const next = new Map<string, number>(); // the next opening tag of each name at or after `at`, or -1
  const find = (name: string, from: number) => {
    let i = lower.indexOf(`<${name}`, from);
    while (i >= 0 && WORD.test(lower[i + name.length + 1] ?? "")) i = lower.indexOf(`<${name}`, i + 1);
    return i;
  };
  let out = "";
  let at = 0;
  for (;;) {
    let start = -1;
    let name = "";
    for (const n of names) {
      let i = next.get(n);
      if (i === undefined || (i >= 0 && i < at)) next.set(n, (i = find(n, at)));
      if (i >= 0 && (start < 0 || i < start)) [start, name] = [i, n];
    }
    if (start < 0) return out + html.slice(at);
    out += html.slice(at, start) + gap;
    const end = lower.indexOf(`</${name}>`, start);
    if (end < 0) return out;
    at = end + name.length + 3;
  }
}

/**
 * The text of an HTML page or email: script, style and head blocks out (or `drop`), a line break per <br> and block end, every other tag
 * replaced by `tag` ("" for email, " " for a page's words), and the common entities read once. Whitespace is left for the caller.
 */
export function htmlToText(html: string, { drop = EMAIL_BLOCKS, tag = "" }: { drop?: readonly string[]; tag?: string } = {}): string {
  return dropBlocks(html.length > MAX_HTML ? html.slice(0, MAX_HTML) : html, drop, tag)
    .replace(BLOCK_END, "\n")
    .replace(TAG, tag)
    .replace(ENTITY, (_, name: string) => ENTITIES[name.toLowerCase()]!);
}
