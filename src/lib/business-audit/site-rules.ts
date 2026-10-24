// The findings our reader can make from the pages read (spec §5.2, §5.4 without the after-hours call, §5.9 links, §5.11-5.14 without the
// speed service's part). Every sentence is a fixed template (spec §3 rule 8); every absence names the pages read (rule 1); a tool's name
// stays in `tool`, never in a sentence (Decision 3). Pure.
import { dayIn, plural } from "@/lib/format";
import { draft, type DraftEvidence, type DraftFinding, type FindingKey } from "./checks";
import { type Detection, type Fingerprint, FINGERPRINTS } from "./fingerprints";
import type { AuditBlock } from "./industries";
import type { ParsedPage } from "./parse";
import { findWords } from "./signals";
import { READABLE_TEXT_MIN } from "./thresholds";

export type SiteInput = {
  pages: ParsedPage[]; // the home page first
  // the pages read only in part (the reader's PARTIAL_CODES): what they show counts, what they do not show proves nothing (review I1)
  partial: string[];
  capturedAt: string;
  detections: Detection[];
  pack: AuditBlock | null;
  // the home page over https: used at all, its certificate, http sending visitors to https (null: the plain address did not answer, so
  // unknown and no finding), and a Strict-Transport-Security header
  https: { used: boolean; certificate_ok: boolean; redirects_to_https: boolean | null; hsts: boolean };
  // robots.txt closes the home page to Googlebot (isAllowed(rules, "/", "Googlebot") is false)
  googlebotBlocked: boolean;
  // the account's time zone: the sentences' dates are its day (fix round 1, I1); UTC when not given
  zone?: string;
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

/** The social profiles the pages link to, one per network (the first link), for the person's newest-post check (spec §5.9, Task 10). */
export function socialProfiles(pages: ParsedPage[]): { network: string; url: string }[] {
  const out = new Map<string, string>();
  for (const link of pages.flatMap((p) => p.links)) {
    const host = hostOf(link.href);
    const site = SOCIAL.find((s) => host === s || host.endsWith(`.${s}`));
    const network = site?.split(".")[0];
    if (network && !out.has(network) && link.href.startsWith("https://") && link.href.length <= 300) out.set(network, link.href);
  }
  return [...out].map(([network, url]) => ({ network, url }));
}
const pathOf = (href: string) => (URL.canParse(href) ? new URL(href).pathname : "");
const isBooking = (link: { href: string; text: string }) => BOOKING.test(link.text) || BOOKING.test(pathOf(link.href).replace(/[/_-]+/g, " "));

export function siteFindings(input: SiteInput): DraftFinding[] {
  const { pages, capturedAt, detections, pack, https } = input;
  const home = pages[0];
  const partial = new Set(input.partial);
  // An absence is judged only on the pages read in full that each hold readable text, and names them (a page built by scripts shows almost
  // none to a reader that runs none). A home page built that way means the site is, so nothing is judged (re-review Minor B). Anything any
  // page shows counts as seen.
  const fullPages = pages.filter((p) => !partial.has(p.url));
  const homeFull = home !== undefined && !partial.has(home.url);
  const shell = homeFull && home.text.length < READABLE_TEXT_MIN;
  const full = shell ? [] : fullPages.filter((p) => p.text.length >= READABLE_TEXT_MIN);
  const readable = full.length > 0;
  const on = dayIn(capturedAt, input.zone ?? "UTC");
  const read: DraftEvidence[] = [{ kind: "pages_read", pages: full.map((p) => p.url), captured_at: capturedAt }];
  const absent = (what: string) => `We did not find ${what} on the ${plural(full.length, "page")} we read on ${on}.`;
  const homeEvidence = (quote?: string): DraftEvidence[] => (home ? [{ kind: "page", url: home.url, ...(quote ? { quote: quote.slice(0, 200) } : {}), captured_at: capturedAt }] : read);
  const seen = (kind: Fingerprint["kind"]) => detections.some((d) => FINGERPRINTS[d.index]?.kind === kind);
  const links = pages.flatMap((p) => p.links);
  const out: DraftFinding[] = [];
  if (pages.length > 0 && !readable) {
    const all: DraftEvidence[] = [{ kind: "pages_read", pages: pages.map((p) => p.url), captured_at: capturedAt }];
    out.push(draft("site_not_readable", fullPages.length === 0
      ? `We could not read your pages in full on ${on}, so we did not judge what is missing from them.`
      : `Your pages show almost no text until a browser runs their scripts, so we did not judge what is missing from them (read ${on}).`, all));
  }
  const lack = (key: FindingKey, what: string, found: boolean) => {
    if (!found && full.length > 0) out.push(draft(key, absent(what), read));
  };

  // §5.2 search basics, on the home page
  if (homeFull && !home.title) out.push(draft("no_title", `Your home page has no page title (read ${on}).`, homeEvidence()));
  if (homeFull && !home.description) out.push(draft("no_description", `Your home page has no search description (read ${on}).`, homeEvidence()));
  if (home?.robots_meta && /(?<![a-z])noindex(?![a-z])/i.test(home.robots_meta)) {
    out.push(draft("not_indexable", `Your home page asks search engines not to list it (read ${on}).`, homeEvidence(home.robots_meta)));
  } else if (home && input.googlebotBlocked) {
    out.push(draft("not_indexable", `Your robots.txt file closes your home page to Google's search crawler (read ${on}).`,
      [{ kind: "page", url: new URL("/robots.txt", home.url).href, captured_at: capturedAt }]));
  }
  lack("no_local_data", "business name, address and phone marked up for search engines",
    pages.some((p) => p.local_business?.name && p.local_business.address && p.local_business.phone));
  lack("phone_not_on_site", "a phone number", pages.some((p) => p.tel.length > 0 || PHONE.test(p.text)));

  // §5.4 ways to book, write and chat
  const booked = seen("booking") || links.some(isBooking);
  lack("no_online_booking", "a way to book online", booked);
  lack("no_web_form", "a contact form", seen("form") || pages.some((p) => p.forms > 0));
  lack("no_chat_or_text", "a way to chat or send a text", seen("chat") || seen("texting") || pages.some((p) => p.sms.length > 0));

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
  if (offered.has("prices")) lack("no_prices_shown", OFFERS.prices.what, Boolean(findWords(pages, [...OFFERS.prices.words])) || pages.some((p) => /\$\s?\d/.test(p.text)));
  if (offered.has("financing")) lack("no_financing_shown", OFFERS.financing.what, seen("financing") || Boolean(findWords(pages, [...OFFERS.financing.words])));
  if (offered.has("membership")) lack("no_membership_shown", OFFERS.membership.what, Boolean(findWords(pages, [...OFFERS.membership.words])));

  // §5.13 security basics (the speed service adds accessibility and mixed content)
  if (!https.used) {
    out.push(draft("no_https", `Your site did not open over a secure (https) connection when we read it on ${on}.`, homeEvidence()));
  } else if (!https.certificate_ok) {
    out.push(draft("certificate_problem", `Your site's security certificate was not valid when we read it on ${on}.`, homeEvidence()));
  } else {
    if (https.redirects_to_https === false) out.push(draft("no_https_redirect", `Your site's plain (http) address did not send visitors to the secure one when we read it on ${on}.`, homeEvidence()));
    if (!https.hsts) out.push(draft("no_hsts", `Your site does not tell browsers to always use its secure connection (read ${on}).`, homeEvidence()));
  }
  lack("no_privacy_policy", "a privacy policy", links.some((l) => /privacy/i.test(l.text) || /privacy/i.test(pathOf(l.href))));

  // §5.9 social profiles linked (their post dates are a person's check)
  lack("no_social_links", "links to social profiles", links.some((l) => SOCIAL.some((s) => hostOf(l.href) === s || hostOf(l.href).endsWith(`.${s}`))));

  // §5.14 the industry's own signals
  for (const s of pack?.signals ?? []) {
    if (full.length === 0 || (s.met_by === "booking" && booked) || findWords(pages, s.words)) continue;
    out.push({ check_key: "industry", key: s.key, kind: "lack", severity: s.severity, sentence: absent(s.lack), values: [], evidence: read });
  }
  return out;
}
