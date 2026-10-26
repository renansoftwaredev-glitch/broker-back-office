// Task R6a-4 (spec pipeline step 4, feasibility §8.1): the free pre-screen, before any audit (it does not count as one). In order: not a national
// brand (no request), the domain resolves, then the home page through the reader (robots.txt first, as for every page): HTTP 200 and HTML,
// not parked or for sale. The lead-generation pattern is a flag for a person, not a drop.
// A site that refuses our reader (401, 403, 429 or 503, or robots.txt closing it) is `phoneOnly`: the lead is not dropped and never retried under
// another name (spec step 5; 11 of 114 sampled sites answered 403, 3 disallowed us).
import "server-only";
import { normaliseAuditUrl, parsePage, type ParsedPage, siteHost } from "@/lib/business-audit/parse";
import type { Reader } from "@/lib/business-audit/reader";
import { leadGenPattern } from "./leadgen";
import { type Dns, resolves, systemDns } from "./mx";

// dns_unknown (R6a-5 fix round 2, EN451): the lookup timed out or failed at a server; the finder asks again in a later call
export type PrescreenFail = "dns" | "dns_unknown" | "http" | "robots" | "parked" | "national_brand" | "not_html";
export type Prescreen = { ok: true; flagged: "leadgen" | null } | { ok: false; reason: PrescreenFail; phoneOnly: boolean };

// The sample's national-brand pages (feasibility appendix rows 74, 102, 122, 123, 144). Code-owned; a domain and its subdomains.
export const NATIONAL_BRAND_DOMAINS: readonly string[] = ["searshomeservices.com", "trane.com", "carrierenterprise.com", "rotorooter.com", "acerts.us"];

// Parked and domain-sale pages: their words, and the parking and marketplace services whose scripts, frames or links they carry.
// ponytail: a marker list from the sample's kinds of page, not a classifier; a parked page it misses still fails "own site" (no phone or
// licence on it). Add markers as runs meet them.
const PARKED_WORDS = ["this domain is for sale", "this domain may be for sale", "domain is for sale", "domain for sale", "buy this domain",
  "make an offer on this domain", "this domain name is for sale", "inquire about this domain", "this domain is parked", "parked free",
  "domain parking", "related searches"];
const PARKED_HOSTS = ["sedoparking.com", "sedo.com", "parkingcrew.net", "bodis.com", "above.com", "afternic.com", "dan.com", "hugedomains.com",
  "undeveloped.com", "domainmarket.com", "parklogic.com"];

const under = (host: string, domains: readonly string[]) => domains.some((d) => host === d || host.endsWith(`.${d}`));

function parked(page: ParsedPage): boolean {
  const words = `${page.title ?? ""} ${page.text}`.toLowerCase();
  const hosts = [new URL(page.url).hostname, ...page.script_hosts, ...page.iframe_hosts, ...page.links.map((l) => new URL(l.href).hostname)];
  return PARKED_WORDS.some((w) => words.includes(w)) || hosts.some((h) => under(h.replace(/^www\./, ""), PARKED_HOSTS));
}

const fail = (reason: PrescreenFail, phoneOnly = false): Prescreen => ({ ok: false, reason, phoneOnly });
// a site that refuses our reader: forbidden, or a rate limit or challenge page (429, 503; review m8), never "dead"
const REFUSING = new Set([401, 403, 429, 503]);

export async function prescreen(url: string, reader: Reader, dns: Dns = systemDns()): Promise<Prescreen> {
  const start = normaliseAuditUrl(url);
  if (!start) return fail("http");
  const host = new URL(start).hostname;
  if (under(siteHost(start), NATIONAL_BRAND_DOMAINS)) return fail("national_brand");
  const resolved = await resolves(host, dns);
  if (resolved === null) return fail("dns_unknown");
  if (!resolved) return fail("dns");
  const home = await reader.page(start);
  if (home.code === "ROBOTS_DISALLOWED" || home.code === "ROBOTS_UNREADABLE") return fail("robots", true);
  if (home.code === "READER_NOT_HTML") return fail("not_html");
  if (REFUSING.has(home.status)) return fail("http", true);
  if (home.status !== 200 || home.html === null) return fail("http");
  const page = parsePage(home.final_url, home.html);
  if (parked(page)) return fail("parked");
  return { ok: true, flagged: leadGenPattern(host, page) ? "leadgen" : null };
}
