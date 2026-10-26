// Task R6a-4 (spec pipeline step 5): is this the business's own site? It must show the record's phone (its last 10 digits) or one of the
// record's licence numbers (from private.licence_records' licence_number, matched to the record by the caller), and every page read must be on
// the record's registrable domain: a site that sent us elsewhere (lead-gen, parked or brand redirect) is never the business's own. Pure.
import type { ParsedPage } from "@/lib/business-audit/parse";

// ponytail: the last two labels, three under a two-part country suffix (co.uk, com.au), not the Public Suffix List; a host under a shared
// platform domain (example.wixsite.com) reads as the platform's. Upgrade: the PSL (tldts) if non-US or platform-hosted sites matter.
const TWO_PART = /^(?:co|com|net|org|gov|edu|ac)\.[a-z]{2}$/;
export function registrableDomain(hostname: string): string {
  const labels = hostname.trim().toLowerCase().replace(/\.+$/, "").split(".");
  return labels.slice(TWO_PART.test(labels.slice(-2).join(".")) ? -3 : -2).join(".");
}

const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;
const last10 = (text: string) => text.replace(/\D/g, "").slice(-10);

// Licence-shaped tokens of the text, upper case without separators: "Lic. # CAC 1810001" gives CAC1810001 and 1810001, "TACLA00012345C"
// gives TACLA00012345C, TACLA00012345 and 00012345 (TDLR's number), "RMP-40001" gives RMP40001 and 40001 (TSBPE's).
function licenceTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const [, prefix, digits, suffix] of text.toUpperCase().matchAll(/(?<![A-Z0-9])([A-Z]{0,6})[\s#:-]{0,2}(\d{4,})([A-Z]?)(?![A-Z0-9])/g)) {
    tokens.add(prefix! + digits! + suffix!).add(prefix! + digits!).add(digits!);
  }
  return tokens;
}

export function confirmOwnSite(pages: ParsedPage[], rec: { phone10?: string; licenceNumbers: string[]; host: string }): boolean {
  const own = registrableDomain(rec.host);
  if (pages.length === 0 || pages.some((p) => registrableDomain(new URL(p.url).hostname) !== own)) return false;
  const phone = rec.phone10 && /^\d{10}$/.test(rec.phone10) ? rec.phone10 : null;
  const licences = rec.licenceNumbers.map((n) => n.toUpperCase().replace(/[^A-Z0-9]/g, "")).filter((n) => n.length >= 4);
  return pages.some((page) => {
    if (phone && (page.tel.some((t) => last10(t) === phone) || [...page.text.matchAll(PHONE)].some(([m]) => last10(m) === phone))) return true;
    const tokens = licenceTokens(page.text);
    return licences.some((n) => tokens.has(n));
  });
}
