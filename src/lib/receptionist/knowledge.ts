// Task RXc-1 (spec rx-receptionist-spec.md §8.2, §8.6, §10.7; EN514 Q2): the receptionist's knowledge base.
//  * The checks every stored fact passes (RC009): the receptionist's own word checks (wordProblem: no promise, tool or AI word, vendor, "bot",
//    amount in digits or words, link, email or phone number; Ruling EN584: no money or offer term). The app checks before it saves, and loadKnowledge checks again before the
//    model reads anything, so a row saved around the app (a member can call the save directly) never reaches a caller.
//  * A page of the client's own site, read with the audit's reader (robots.txt, the SSRF guard, size and time limits, redirects within the
//    site only): its title and its visible text outside the menus, header, footer and forms, sentence by sentence; a sentence that fails a
//    check is dropped and the rest is kept, up to 3,000 characters [A].
//  * What the brain reads (receptionistSystem's `knowledge`, step.ts): the business's facts read live (weekly hours, services by name and
//    length, the ways to book; never a price, EN514 Q2), then the entries that are on: questions and answers, notes, pages. At most 60,000
//    characters of entries [A]; the database keeps a client under it, and this cut is the backstop. Plain text inside the system prompt's
//    data block (asData), so a page's words are data, never instructions.
// The model's cost of the knowledge is the prompt's: the driver adds each call's usage with ai_usage_add against the AI cap (§15.5). RXc-1
// makes no model call of its own.
import "server-only";
import { parse, type DefaultTreeAdapterTypes as T } from "parse5";
import { DbError } from "@/lib/automation/errors";
import type { Reader } from "@/lib/business-audit/reader";
import { type HoursRange, weekWords } from "@/lib/conversations/hours";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { type WordProblem, wordProblem } from "./checks";
import { KNOWLEDGE_BUDGET, type KnowledgeKind, lengthWords, PAGE_CHARS, TITLE_MAX, visitWords } from "./knowledge-words";

// ---------------------------------------------------------------- the checks

// Ruling EN584 (RXc-4 review C1): every check of what the knowledge keeps (an entry on save and on load, a page's sentences, the facts' names)
// is wordProblem with its money and offer terms: no discount, special, offer, percentage or financing ever enters the knowledge. C600 fix 2b:
// `funding`, the client is on funding (a bare figure such as "50k" counts there too); a caller that does not know leaves it out (true)
const problemOf = (text: string, business: string, funding: boolean) => wordProblem(text, business, true, funding);

/** The first word problem among an entry's texts (RC009), or null. The business's own name is not checked. */
export function entryProblem(texts: readonly (string | null | undefined)[], business: string, funding = true): WordProblem | null {
  for (const text of texts) {
    const problem = text ? problemOf(text, business, funding) : null;
    if (problem) return problem;
  }
  return null;
}

// ---------------------------------------------------------------- a page

// What a visitor never reads as the page's own content: the head, scripts, the site's menus, header, footer, side panels and forms.
const SKIP = new Set(["head", "script", "style", "noscript", "template", "nav", "header", "footer", "aside", "form", "svg", "iframe", "button", "select", "textarea"]);
// Elements that start a new line of text.
const BLOCK = new Set(["address", "article", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "li",
  "main", "ol", "p", "pre", "section", "table", "td", "th", "tr", "ul", "body"]);

// Fix round 1 (EN537, I2): a control character (C0, DEL, C1) is a space, so a kept page never fails the database's checks on every try
const squash = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();
const isElement = (node: T.Node): node is T.Element => "tagName" in node;
const children = (node: T.Node): T.ChildNode[] => ("childNodes" in node ? node.childNodes : []);
const attr = (el: T.Element, name: string) => el.attrs.find((a) => a.name === name)?.value;
const hidden = (el: T.Element) => attr(el, "hidden") !== undefined || attr(el, "aria-hidden") === "true";

// The page's title and its lines of visible text, in order: from <main> when it has one, else the whole body.
function pageLines(html: string): { title: string | null; lines: string[] } {
  const doc = parse(html);
  let title: string | null = null;
  let main: T.Element | null = null;
  const find: T.Node[] = [doc];
  while (find.length > 0) {
    const node = find.pop()!;
    if (isElement(node) && node.tagName === "title" && title === null) title = squash(children(node).map((c) => (c as T.TextNode).value ?? "").join(" "));
    if (isElement(node) && node.tagName === "main" && main === null && !hidden(node)) main = node;
    find.push(...[...children(node)].reverse());
  }
  const out: string[] = [];
  const stack: (T.Node | "\n")[] = [main ?? doc];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node === "\n") {
      out.push("\n");
      continue;
    }
    if (node.nodeName === "#text") {
      out.push((node as T.TextNode).value);
      continue;
    }
    if (isElement(node)) {
      if (SKIP.has(node.tagName) || hidden(node)) continue;
      if (BLOCK.has(node.tagName)) {
        out.push("\n");
        stack.push("\n");
      }
    }
    for (const child of [...children(node)].reverse()) stack.push(child);
  }
  return { title: title || null, lines: out.join(" ").split("\n").map(squash).filter(Boolean) };
}

// A line's sentences: split after . ! or ? before a capital letter, a digit or an opening quote or bracket.
const sentences = (line: string) => line.split(/(?<=[.!?]["')\]]*)\s+(?=[\p{Lu}\p{N}"“(])/u);

/** A cut at a word boundary, with no ellipsis. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const at = text.lastIndexOf(" ", max);
  return text.slice(0, at > max / 2 ? at : max).trim();
}

/**
 * What is kept of a page: its title (null when it has none or it fails a check), and its text, one line a block, each sentence that passes
 * the word checks, up to PAGE_CHARS. A sentence that does not fit is skipped and the next ones are tried. A line seen already (a menu
 * repeated in the content) is kept once. Fix round 1 (EN537, I1): each sentence is checked with the text kept so far, as the loader checks
 * the whole text, so a match across two sentences (a phone-like run of digits, a number then a money word) never takes the page out.
 */
export function keptPage(html: string, business: string, funding = true): { title: string | null; body: string } {
  const { title, lines } = pageLines(html);
  const seen = new Set<string>();
  let body = "";
  for (const line of lines) {
    if (body.length >= PAGE_CHARS - 1) break;
    if (seen.has(line)) continue;
    seen.add(line);
    let started = false; // a sentence of this line is kept: the next joins it with a space, else it starts a new line
    for (const sentence of sentences(line)) {
      const next = body ? `${body}${started ? " " : "\n"}${sentence}` : sentence;
      if (next.length > PAGE_CHARS || problemOf(next, business, funding)) continue;
      body = next;
      started = true;
    }
  }
  const named = title ? cut(title, TITLE_MAX) : null;
  return { title: named && !problemOf(named, business, funding) ? named : null, body };
}

export type PageRead = { ok: true; url: string; title: string | null; body: string } | { ok: false; code: string };

/**
 * One page read with the audit's reader (robots.txt, the SSRF guard, a 2 MB and 10 s limit, redirects within the site only) and kept as
 * keptPage keeps it. `url` is where the page was read (the address after any redirect within the site). A page that gives nothing usable
 * is KNOWLEDGE_EMPTY. A page cut at 2 MB or broken off is read for what came.
 */
export async function readPage(reader: Reader, url: string, business: string, notAfter: number, funding = true): Promise<PageRead> {
  const page = await reader.page(url, notAfter);
  if (page.html === null) return { ok: false, code: page.code ?? `READER_HTTP_${page.status}` };
  const kept = keptPage(page.html, business, funding);
  return kept.body ? { ok: true, url: page.final_url, ...kept } : { ok: false, code: "KNOWLEDGE_EMPTY" };
}

// ---------------------------------------------------------------- what the brain reads

export type KnowledgeEntry = { kind: KnowledgeKind; title: string | null; question: string | null; body: string };
export type BusinessFacts = {
  business: string;
  timeZone: string;
  hours: HoursRange[];
  services: { name: string; duration_min: number }[];
  calendars: { name: string; location_kind: string }[];
  funding?: boolean; // C600 fix 2b: the client is on funding (left out: true)
};

/** The facts the brain gets: a service or a calendar whose name fails a word check is left out. Fix round 1 (EN537, m7): the Knowledge
 *  screen shows these same ones. */
export function keptFacts(facts: BusinessFacts): BusinessFacts {
  const ok = (name: string) => problemOf(name, facts.business, facts.funding ?? true) === null;
  return { ...facts, services: facts.services.filter((s) => ok(s.name)), calendars: facts.calendars.filter((c) => ok(c.name)) };
}

/**
 * The knowledge text: the facts (keptFacts), then the entries that pass the word checks, in the order given (questions and answers, notes,
 * pages), up to KNOWLEDGE_BUDGET characters of entries. Never a price: no price is read.
 */
export function knowledgeText(given: BusinessFacts, entries: readonly KnowledgeEntry[]): string {
  const facts = keptFacts(given);
  const services = facts.services.map((s) => `${s.name} (${lengthWords(s.duration_min)})`);
  const calendars = facts.calendars.map((c) => `${c.name} (${visitWords(c.location_kind)})`);
  const out = [
    "Business facts:",
    `- Hours (${facts.timeZone}): ${facts.hours.length > 0 ? weekWords(facts.hours) : "none are set"}.`,
    ...(services.length > 0 ? [`- Services and how long each takes: ${services.join("; ")}.`] : []),
    ...(calendars.length > 0 ? [`- Ways to book: ${calendars.join("; ")}.`] : []),
  ];
  let used = 0;
  const kept = entries.filter((e) => {
    const size = (e.title?.length ?? 0) + (e.question?.length ?? 0) + e.body.length;
    if (used + size > KNOWLEDGE_BUDGET || entryProblem([e.title, e.question, e.body], facts.business, facts.funding ?? true)) return false;
    used += size;
    return true;
  });
  const faqs = kept.filter((e) => e.kind === "faq");
  const notes = kept.filter((e) => e.kind === "note");
  const pages = kept.filter((e) => e.kind === "page");
  if (faqs.length > 0) out.push("", "Questions and answers:", ...faqs.flatMap((e) => [`Q: ${e.question}`, `A: ${e.body}`]));
  if (notes.length > 0) out.push("", "Notes:", ...notes.map((e) => `- ${e.title ? `${e.title}: ` : ""}${e.body}`));
  if (pages.length > 0) out.push("", "From the business's website:", ...pages.flatMap((e) => [`Page${e.title ? ` "${e.title}"` : ""}:`, e.body]));
  return out.join("\n");
}

const KIND_ORDER: Record<KnowledgeKind, number> = { faq: 0, note: 1, page: 2 };

/**
 * The seam the brain reads (receptionistSystem's `knowledge`): the client's facts and its entries that are on, read through its own
 * scopedDb (the driver's, RXa-3b; the text runner's, RXc-3), as knowledgeText writes them. A failed read throws; nothing is logged.
 */
export async function loadKnowledge(db: ScopedDb, client: { business: string; timeZone: string; funding?: boolean }): Promise<string> {
  const [hours, services, calendars, entries] = await Promise.all([
    db.select("client_business_hours", "weekday, opens, closes"),
    db.select("services", "name, duration_min").eq("active", true).order("sort").order("name"),
    db.select("calendars", "name, location_kind").eq("active", true).order("name"),
    db.select("receptionist_knowledge", "id, kind, title, question, body").eq("status", "active").order("id"),
  ]);
  const failed = [hours, services, calendars, entries].find((r) => r.error);
  if (failed?.error) throw new DbError("read the receptionist's knowledge", failed.error.code);
  const rows = (entries.data ?? []) as unknown as (KnowledgeEntry & { id: number })[];
  return knowledgeText(
    {
      business: client.business,
      timeZone: client.timeZone,
      funding: client.funding ?? true,
      hours: (hours.data ?? []) as unknown as HoursRange[],
      services: (services.data ?? []) as unknown as BusinessFacts["services"],
      calendars: (calendars.data ?? []) as unknown as BusinessFacts["calendars"],
    },
    [...rows].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id - b.id),
  );
}
