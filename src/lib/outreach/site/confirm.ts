// Task R6a-4 (spec pipeline step 5): is this the business's own site? Its home page (the first page read, at its final address) must be on
// the record's registrable domain: a site that sent us elsewhere (lead-gen, parked or brand redirect) is never the business's own. Then a
// page on that domain must show the record's phone (its last 10 digits) or one of the record's licence numbers (from private.licence_records'
// licence_number, matched to the record by the caller). A page on another domain (a privacy policy hosted elsewhere, fix round 1) confirms
// nothing. Pure.
import { SITE_BUILDERS as BUILDERS } from "@/lib/business-audit/hosts";
import type { ParsedPage } from "@/lib/business-audit/parse";

// ponytail: the last two labels, three under a two-part suffix: a country's (co.uk, com.au), a US state's (fl.us) or a site builder's shared
// domain (joes.wixsite.com, review m5; the builders are the one shared-host list's, R6a-5 fix round 2). Not the Public Suffix List.
// Upgrade: the PSL (tldts) if other hosts or countries matter.
const TWO_PART = /^(?:(?:co|com|net|org|gov|edu|ac)\.[a-z]{2}|[a-z]{2}\.us)$/;
const SITE_BUILDERS = new Set(BUILDERS);
export function registrableDomain(hostname: string): string {
  const labels = hostname.trim().toLowerCase().replace(/\.+$/, "").split(".");
  const last2 = labels.slice(-2).join(".");
  return labels.slice(TWO_PART.test(last2) || SITE_BUILDERS.has(last2) ? -3 : -2).join(".");
}

const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;
const last10 = (text: string) => text.replace(/\D/g, "").slice(-10);

// Licence-shaped tokens of the text, upper case without separators: "Lic. # CAC 1810001" gives CAC1810001 and 1810001, "TACLA00012345C"
// gives TACLA00012345C, TACLA00012345 and 00012345 (TDLR's number), "RMP-40001" gives RMP40001 and 40001 (TSBPE's). `marked` holds the
// numbers written with a board's letters or right after a licence word: a short number counts only there, never as a ZIP code or street
// number (review m7).
const BOARD = new Set(["CAC", "CFC", "CMC", "CGC", "CBC", "CRC", "CCC", "CPC", "EC", "ER", "RA", "RF", "TACLA", "TACLB", "RMP", "MPL", "M", "J"]);
const LICENCE_WORD = /(?:LIC(?:EN[CS]E)?|LICENSED|REG(?:ISTRATION)?)\.?\s*(?:#|NO\.?|NUMBER)?\s*[:#]?\s*$/;
function licenceTokens(text: string): { all: Set<string>; marked: Set<string> } {
  const all = new Set<string>();
  const marked = new Set<string>();
  const upper = text.toUpperCase();
  for (const m of upper.matchAll(/(?<![A-Z0-9])([A-Z]{0,6})[\s#:-]{0,2}(\d{4,})([A-Z]?)(?![A-Z0-9])/g)) {
    const [, prefix, digits, suffix] = m;
    all.add(prefix! + digits! + suffix!).add(prefix! + digits!).add(digits!);
    if (BOARD.has(prefix!) || (prefix === "" && LICENCE_WORD.test(upper.slice(Math.max(0, m.index! - 25), m.index)))) marked.add(digits!);
  }
  return { all, marked };
}
const SHORT = /^\d{1,5}$/;

export function confirmOwnSite(pages: ParsedPage[], rec: { phone10?: string; licenceNumbers: string[]; host: string }): boolean {
  const own = registrableDomain(rec.host);
  const onOwn = (p: ParsedPage) => registrableDomain(new URL(p.url).hostname) === own;
  if (pages.length === 0 || !onOwn(pages[0]!)) return false;
  const phone = rec.phone10 && /^\d{10}$/.test(rec.phone10) ? rec.phone10 : null;
  const licences = rec.licenceNumbers.map((n) => n.toUpperCase().replace(/[^A-Z0-9]/g, "")).filter((n) => n.length >= 4);
  return pages.filter(onOwn).some((page) => {
    if (phone && (page.tel.some((t) => last10(t) === phone) || [...page.text.matchAll(PHONE)].some(([m]) => last10(m) === phone))) return true;
    const tokens = licenceTokens(page.text);
    return licences.some((n) => (SHORT.test(n) ? tokens.marked : tokens.all).has(n));
  });
}
