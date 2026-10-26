// Task R6a-4 (spec pipeline step 8): the pages the address finder reads, every one through the audit's reader (robots.txt, the SSRF guard, a
// second or the site's Crawl-delay between requests to one site): the home page, up to five contact, about, booking or request pages of the
// same site, and the best privacy-policy link, where most "will not share" notices sit (feasibility §6 item 3).
// Fix round 1 (EN441, review I1): the privacy link is the best of every page read, not the first: a policy, notice or statement beats
// privacy choices, opt-out, cookie or "do not sell" pages, the site's own beats another host's at the same rank, and a policy hosted on
// another domain is read too (through the same reader). confirmOwnSite and findAddresses take only its notice, never its phone or addresses.
// EN428 C26: the light audit later reads the same site again through its own reader; sharing one read is the upgrade path (carried, with
// review m9: one reader per site for both, so the audit's first request also waits its turn).
import "server-only";
import { normaliseAuditUrl, parsePage, type ParsedPage, siteHost } from "@/lib/business-audit/parse";
import { isPlatformHost, type Reader } from "@/lib/business-audit/reader";

// In rank order, as the audit's pickPages ranks: an address or link text holding an earlier word is read first.
const WANTED = ["contact", "about", "book", "schedul", "appointment", "request", "quote", "estimate"] as const;
const MAX_WANTED = 5;
const PRIVACY = "privacy";
const POLICY = /privacy[\s/_-]*(?:policy|notice|statement)/;
const NOT_POLICY = /choices|do[\s_-]*not[\s_-]*sell|opt[\s_-]*out|ccpa|cookie|privacy[\s_-]*rights/;
const privacyRank = (words: string) => (POLICY.test(words) ? 0 : NOT_POLICY.test(words) ? 2 : 1);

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
  // a page with no query string and not Cloudflare's own (/cdn-cgi/, review m3), as its address, whether it is on this site, and the
  // address's and the link's words in lower case
  const linkOf = (link: { href: string; text: string }) => {
    const target = URL.canParse(link.href) && new URL(link.href).search === "" ? normaliseAuditUrl(link.href) : null;
    if (!target || new URL(target).pathname.startsWith("/cdn-cgi/")) return null;
    return { url: target, same: siteHost(target) === site, words: `${new URL(target).pathname} ${link.text}`.toLowerCase() };
  };
  const read = async (next: string) => {
    asked.add(next);
    const page = await reader.page(next);
    if (!page.html || got.has(page.final_url)) return;
    got.add(page.final_url);
    pages.push(parsePage(page.final_url, page.html));
  };

  const wanted = pages[0]!.links
    .map(linkOf)
    .filter((l): l is NonNullable<typeof l> => l !== null && l.same && !l.words.includes(PRIVACY))
    .map((l, order) => ({ ...l, order, rank: WANTED.findIndex((w) => l.words.includes(w)) }))
    .filter((l) => l.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  const picked: string[] = [];
  for (const l of wanted) if (fresh(l.url) && !picked.includes(l.url) && picked.length < MAX_WANTED) picked.push(l.url);
  for (const next of picked) await read(next);

  const [privacy] = pages
    .flatMap((p) => p.links)
    .map(linkOf)
    .filter((l): l is NonNullable<typeof l> => l !== null && l.words.includes(PRIVACY) && fresh(l.url) && !isPlatformHost(new URL(l.url).hostname))
    .map((l, order) => ({ ...l, order, rank: privacyRank(l.words) }))
    .sort((a, b) => a.rank - b.rank || Number(b.same) - Number(a.same) || a.order - b.order);
  if (privacy) await read(privacy.url);
  return pages;
}
