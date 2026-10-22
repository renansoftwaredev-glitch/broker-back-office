// Which pages of a site the audit reads (spec §14): the home page, then same-site pages from its links and the sitemap, the ones that
// answer the checks first (booking, prices, services, team, offers, contact). No query strings and no files. Pure.
import { normaliseAuditUrl, type ParsedPage, siteHost } from "./parse";
import { READER_MAX_PAGES } from "./thresholds";

// In rank order: an address or link text holding an earlier word is read first.
export const PICK_WORDS = ["book", "schedule", "appointment", "consult", "pricing", "prices", "services", "about", "team", "providers", "financing",
  "membership", "plans", "gallery", "before-after", "contact", "faq", "reviews", "emergency"] as const;

const FILE = /\.(?:pdf|jpe?g|png|gif|webp|svg|ico|zip|docx?|xlsx?|pptx?|mp3|mp4|mov|avi|css|js|json|xml|txt|ics|csv)$/i;

const rank = (words: string): number => {
  const at = PICK_WORDS.findIndex((w) => words.includes(w));
  return at < 0 ? PICK_WORDS.length : at;
};

export function pickPages(home: ParsedPage, sitemapUrls: string[], max = READER_MAX_PAGES): string[] {
  const site = siteHost(home.url);
  const seen = new Set([home.url]);
  const candidates: { url: string; rank: number; order: number }[] = [];
  const offer = (href: string, text: string) => {
    if (!URL.canParse(href) || new URL(href).search !== "") return;
    const url = normaliseAuditUrl(href);
    if (!url || seen.has(url) || siteHost(url) !== site || FILE.test(new URL(url).pathname)) return;
    seen.add(url);
    candidates.push({ url, rank: rank(`${new URL(url).pathname} ${text}`.toLowerCase()), order: candidates.length });
  };
  for (const link of home.links) offer(link.href, link.text);
  for (const url of sitemapUrls) offer(url, "");
  candidates.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return [home.url, ...candidates.map((c) => c.url)].slice(0, max);
}
