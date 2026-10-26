// Task R6a-4 (spec pipeline step 4, feasibility §6 item 1): the lead-generation pattern. A flag that sends the site to "Check these" for a
// person (about half a minute), never a drop: real sites fit it too. Pure.
// The sample's lead-gen sites used keyword domains, generic names and broad city lists, and none of the 12 readable ones showed a licence
// number (32 of 63 own sites did). Flagged: no licence number on the home page, and a keyword domain or a broad list of cities.
// ponytail: the "generic or inconsistent name" and "no licence-file match" parts need the record; R6a-5 holds both and can add them.
import type { ParsedPage } from "@/lib/business-audit/parse";
import { registrableDomain } from "./confirm";

const KEYWORD_TLDS = new Set(["repair", "services", "plumbing", "contractors"]);
const TRADE = /plumb|hvac|aircondition|heating|cooling|furnace|waterheater|drain|sewer|roof|electric|ac(?=repair|service|install)/;
const SERVICE = /repair|service|install|contractor|nearme|24hour|247|emergency|best|cheap|expert|pros?$/;

/** A domain made of trade and service words ("planohvaccontractor.com"), with "--" in it, or under a keyword TLD (".repair"). The site's
 * own label is judged, so a name under a site builder's domain counts ("dallas-ac-repair.wixsite.com", review m5). */
export function keywordDomain(hostname: string): boolean {
  const domain = registrableDomain(hostname);
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  const label = domain.split(".")[0]!;
  const word = label.replace(/-/g, "");
  return KEYWORD_TLDS.has(tld) || label.includes("--") || (TRADE.test(word) && SERVICE.test(word));
}

// "Lic. # CAC1810001", "License TACLA00012345C", or a Florida or Texas board's number on its own. After a licence word the number needs five
// digits or more, so "licensed since 2005" is no licence number (review m4).
const LICENCE = [/\b(?:lic(?:ense|ence)?|licensed|reg(?:istration)?)\b[^0-9]{0,20}\d{5,}/i,
  /\b(?:CAC|CFC|CMC|CGC|CBC|CRC|CCC|EC|ER|RA|RF|TACL[AB]|RMP|MPL)[- ]?\d{4,}[A-Z]?\b/];
// Ten or more capitalised names in one comma list ("Dallas, Plano, Irving, ...").
const CITY_LIST = /(?:\b[A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+)?, ){9,}[A-Z]/;

export function leadGenPattern(hostname: string, home: ParsedPage): boolean {
  if (LICENCE.some((re) => re.test(home.text))) return false;
  return keywordDomain(hostname) || CITY_LIST.test(home.text);
}
