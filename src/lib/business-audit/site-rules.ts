// The findings our reader can make from the pages read (spec §5.2, §5.4 without the after-hours call, §5.9 links, §5.11-5.14 without the
// speed service's part). Every sentence is a fixed template (spec §3 rule 8); every absence names the pages read (rule 1); a tool's name
// stays in `tool`, never in a sentence (Decision 3). Pure.
import { dayWords, plural } from "@/lib/format";
import { draft, type DraftEvidence, type DraftFinding } from "./checks";
import { type Detection, type Fingerprint, FINGERPRINTS } from "./fingerprints";
import type { AuditBlock } from "./industries";
import type { ParsedPage } from "./parse";
import { findWords } from "./signals";

export type SiteInput = {
  pages: ParsedPage[]; // the home page first
  pagesRead: string[];
  capturedAt: string;
  detections: Detection[];
  pack: AuditBlock | null;
  // the home page over https: used at all, its certificate, http sending visitors to https, and a Strict-Transport-Security header
  https: { used: boolean; certificate_ok: boolean; redirects_to_https: boolean; hsts: boolean };
  // robots.txt closes the home page to Googlebot (isAllowed(rules, "/", "Googlebot") is false)
  googlebotBlocked: boolean;
};

const BOOKING = /(?<![\p{L}\p{N}])(?:book|booking|schedule|appointments?|reserve)(?![\p{L}\p{N}])/iu;
const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}/;
const SOCIAL = ["instagram.com", "facebook.com", "tiktok.com", "youtube.com", "linkedin.com"];
const OFFERS = {
  prices: { what: "prices or price ranges", words: ["pricing", "price list", "prices", "starting at", "starts at"] },
  financing: { what: "a financing option", words: ["financing", "finance options", "payment plan", "payment plans", "pay over time", "monthly payments", "carecredit", "care credit", "sunbit", "wisetack"] },
  membership: { what: "a membership or plan", words: ["membership", "memberships", "members", "member pricing", "membership plan", "vip program", "vip club", "loyalty program", "monthly plan"] },
} as const;
const TOOL_WORDS: Record<Fingerprint["kind"], string> = {
  booking: "an online booking tool", chat: "a chat tool", form: "a form tool", reviews: "a reviews tool", site_builder: "a website builder",
  financing: "a financing option", texting: "a texting tool", other: "a marketing or call tracking tool",
};

const hostOf = (href: string) => (URL.canParse(href) ? new URL(href).hostname.toLowerCase() : "");
const pathOf = (href: string) => (URL.canParse(href) ? new URL(href).pathname : "");
const isBooking = (link: { href: string; text: string }) => BOOKING.test(link.text) || BOOKING.test(pathOf(link.href).replace(/[/_-]+/g, " "));

export function siteFindings(input: SiteInput): DraftFinding[] {
  const { pages, pagesRead, capturedAt, detections, pack, https } = input;
  const home = pages[0];
  const on = dayWords(capturedAt);
  const read: DraftEvidence[] = [{ kind: "pages_read", pages: pagesRead, captured_at: capturedAt }];
  const absent = (what: string) => `We did not find ${what} on the ${plural(pagesRead.length, "page")} we read on ${on}.`;
  const homeEvidence = (quote?: string): DraftEvidence[] => (home ? [{ kind: "page", url: home.url, ...(quote ? { quote: quote.slice(0, 200) } : {}), captured_at: capturedAt }] : read);
  const seen = (kind: Fingerprint["kind"]) => detections.some((d) => FINGERPRINTS[d.index]?.kind === kind);
  const links = pages.flatMap((p) => p.links);
  const out: DraftFinding[] = [];

  // §5.2 search basics, on the home page
  if (home && !home.title) out.push(draft("no_title", `Your home page has no page title (read ${on}).`, homeEvidence()));
  if (home && !home.description) out.push(draft("no_description", `Your home page has no search description (read ${on}).`, homeEvidence()));
  if (home?.robots_meta && /(?<![a-z])noindex(?![a-z])/i.test(home.robots_meta)) {
    out.push(draft("not_indexable", `Your home page asks search engines not to list it (read ${on}).`, homeEvidence(home.robots_meta)));
  } else if (home && input.googlebotBlocked) {
    out.push(draft("not_indexable", `Your robots.txt file closes your home page to Google's search crawler (read ${on}).`,
      [{ kind: "page", url: new URL("/robots.txt", home.url).href, captured_at: capturedAt }]));
  }
  if (!pages.some((p) => p.local_business?.name && p.local_business.address && p.local_business.phone)) {
    out.push(draft("no_local_data", absent("business name, address and phone marked up for search engines"), read));
  }
  if (!pages.some((p) => p.tel.length > 0 || PHONE.test(p.text))) out.push(draft("phone_not_on_site", absent("a phone number"), read));

  // §5.4 ways to book, write and chat
  if (!seen("booking") && !links.some(isBooking)) out.push(draft("no_online_booking", absent("a way to book online"), read));
  if (!seen("form") && !pages.some((p) => p.forms > 0)) out.push(draft("no_web_form", absent("a contact form"), read));
  if (!seen("chat") && !seen("texting") && !pages.some((p) => p.sms.length > 0)) out.push(draft("no_chat_or_text", absent("a way to chat or send a text"), read));

  // §5.11 tools seen
  for (const d of detections) {
    const f = FINGERPRINTS[d.index];
    if (!f) continue;
    const where = d.url === home?.url ? "your home page" : `your page ${pathOf(d.url)}`;
    const evidence: DraftEvidence[] = d.from === "page"
      ? [{ kind: "page", url: d.url, captured_at: capturedAt }]
      : [{ kind: "api", service: "Google's mobile speed test", url: d.url, fields: ["lighthouseResult.audits.network-requests"], captured_at: capturedAt }];
    out.push({ ...draft("tool_seen", `We saw ${TOOL_WORDS[f.kind]} on ${where} on ${on}.`, evidence), tool: { name: f.name, catalog: f.tool, kind: f.kind, host_or_link: d.host_or_link } });
  }

  // §5.12 offers, only those the industry lists
  const offered = new Set(pack?.offers ?? []);
  if (offered.has("prices") && !findWords(pages, [...OFFERS.prices.words]) && !pages.some((p) => /\$\s?\d/.test(p.text))) out.push(draft("no_prices_shown", absent(OFFERS.prices.what), read));
  if (offered.has("financing") && !seen("financing") && !findWords(pages, [...OFFERS.financing.words])) out.push(draft("no_financing_shown", absent(OFFERS.financing.what), read));
  if (offered.has("membership") && !findWords(pages, [...OFFERS.membership.words])) out.push(draft("no_membership_shown", absent(OFFERS.membership.what), read));

  // §5.13 security basics (the speed service adds accessibility and mixed content)
  if (!https.used) {
    out.push(draft("no_https", `Your site did not open over a secure (https) connection when we read it on ${on}.`, homeEvidence()));
  } else if (!https.certificate_ok) {
    out.push(draft("certificate_problem", `Your site's security certificate was not valid when we read it on ${on}.`, homeEvidence()));
  } else {
    if (!https.redirects_to_https) out.push(draft("no_https_redirect", `Your site's plain (http) address did not send visitors to the secure one when we read it on ${on}.`, homeEvidence()));
    if (!https.hsts) out.push(draft("no_hsts", `Your site does not tell browsers to always use its secure connection (read ${on}).`, homeEvidence()));
  }
  if (!links.some((l) => /privacy/i.test(l.text) || /privacy/i.test(pathOf(l.href)))) out.push(draft("no_privacy_policy", absent("a privacy policy"), read));

  // §5.9 social profiles linked (their post dates are a person's check)
  if (!links.some((l) => SOCIAL.some((s) => hostOf(l.href) === s || hostOf(l.href).endsWith(`.${s}`)))) {
    out.push(draft("no_social_links", absent("links to social profiles"), read));
  }

  // §5.14 the industry's own signals
  for (const s of pack?.signals ?? []) {
    if (findWords(pages, s.words)) continue;
    out.push({ check_key: "industry", key: s.key, kind: "lack", severity: s.severity, sentence: absent(s.lack), values: [], evidence: read });
  }
  return out;
}
