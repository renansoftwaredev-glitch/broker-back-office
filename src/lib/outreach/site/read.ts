// Task R6a-4 (spec pipeline step 8): the pages the address finder reads, every one through the audit's reader (robots.txt, the SSRF guard, a
// second or the site's Crawl-delay between requests to one site): the home page, up to five contact, about, booking or request pages of the
// same site, and the first privacy-policy link, where most "will not share" notices sit (feasibility §6 item 3).
// ponytail: same-site pages only, so a privacy policy hosted by another service is not read; reading it would need confirmOwnSite to set
// such pages aside first. Upgrade then.
// EN428 C26: the light audit later reads the same site again through its own reader; sharing one read is the upgrade path (carried).
import "server-only";
import { normaliseAuditUrl, parsePage, type ParsedPage, siteHost } from "@/lib/business-audit/parse";
import type { Reader } from "@/lib/business-audit/reader";

// In rank order, as the audit's pickPages ranks: an address or link text holding an earlier word is read first.
const WANTED = ["contact", "about", "book", "schedul", "appointment", "request", "quote", "estimate"] as const;
const PRIVACY = "privacy";
const MAX_WANTED = 5;

export async function readSitePages(url: string, reader: Reader): Promise<ParsedPage[]> {
  const start = normaliseAuditUrl(url);
  if (!start) return [];
  const home = await reader.page(start);
  if (!home.html) return [];
  const pages = [parsePage(home.final_url, home.html)];
  const site = siteHost(home.final_url);
  const asked = new Set([start]);
  const got = new Set([home.final_url]); // the pages kept, by the address they were read at
  const fresh = (address: string) => !asked.has(address) && !got.has(address);
  // a same-site page with no query string, as the address and the link's words in lower case
  const sameSite = (link: { href: string; text: string }) => {
    const target = URL.canParse(link.href) && new URL(link.href).search === "" ? normaliseAuditUrl(link.href) : null;
    return target && siteHost(target) === site ? { url: target, words: `${new URL(target).pathname} ${link.text}`.toLowerCase() } : null;
  };
  const read = async (next: string) => {
    asked.add(next);
    const page = await reader.page(next);
    if (!page.html || got.has(page.final_url)) return;
    got.add(page.final_url);
    pages.push(parsePage(page.final_url, page.html));
  };

  const wanted = pages[0]!.links
    .map(sameSite)
    .filter((l): l is NonNullable<typeof l> => l !== null && !l.words.includes(PRIVACY))
    .map((l, order) => ({ ...l, order, rank: WANTED.findIndex((w) => l.words.includes(w)) }))
    .filter((l) => l.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  const picked: string[] = [];
  for (const l of wanted) if (fresh(l.url) && !picked.includes(l.url) && picked.length < MAX_WANTED) picked.push(l.url);
  for (const next of picked) await read(next);

  const privacy = pages.flatMap((p) => p.links).map(sameSite).find((l) => l !== null && l.words.includes(PRIVACY) && fresh(l.url));
  if (privacy) await read(privacy.url);
  return pages;
}
