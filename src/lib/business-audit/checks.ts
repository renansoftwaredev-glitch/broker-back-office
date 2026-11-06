// The audit's fourteen checks and its generic findings (spec §5, severities §6). Pure: the worker, the report and the screens read it.
// A pack's own signals (industries.ts) are findings of the "industry" check and are not listed here.
import type { Fingerprint } from "./fingerprints";

export const CHECK_KEYS = ["speed", "search", "answers", "booking", "response", "reviews", "profile", "ads", "social", "competitors", "tools", "offers", "basics", "industry"] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];
// A light audit (Ruling EN414): the automated checks the lead engine needs, no person check (the migration business_audit_light holds the same 7).
export const LIGHT_CHECKS = ["speed", "search", "booking", "tools", "offers", "basics", "industry"] as const satisfies readonly CheckKey[];

// The names a prospect reads. The answer check is "Assistant answers" (spec §3 rule 6); Google is a source the prospect can check (Decision 3).
export const CHECK_LABELS: Record<CheckKey, string> = {
  speed: "Site speed and mobile",
  search: "Search basics",
  answers: "Assistant answers",
  booking: "Online booking and after-hours",
  response: "Test call and text",
  reviews: "Reviews",
  profile: "Google profile",
  ads: "Ads running",
  social: "Social activity",
  competitors: "Nearby competitors",
  tools: "Tools on the site",
  offers: "Prices, financing and memberships",
  basics: "Accessibility and security basics",
  industry: "Industry checks",
};

// `need` is the default fix for a lack (a capability, never a product; a pack may override it), null for information. `live` marks a
// finding computed from Google data at render, never stored (spec §7).
export type FindingDef = { check: CheckKey; kind: "lack" | "info"; severity: 1 | 2 | 3 | 4 | 5; need: string | null; live?: true };

// Severity (spec §6, 2e's strengths): the call, text and review lacks 4, no online booking 3, other lacks 2, information 1.
const lack = (check: CheckKey, need: string, severity: 2 | 3 | 4 = 2): FindingDef => ({ check, kind: "lack", severity, need });
const info = (check: CheckKey): FindingDef => ({ check, kind: "info", severity: 1, need: null });
const live = (def: FindingDef): FindingDef => ({ ...def, live: true });

const ANSWERED = "Every call answered or returned within minutes, day and night";

export const FINDINGS = {
  // §5.1 (a lab score of 50 to 89 and missing field data are information)
  speed_poor_field: lack("speed", "A site that loads quickly on phones for real visitors"),
  speed_poor_lab: lack("speed", "A site that loads quickly on phones"),
  no_mobile_viewport: lack("speed", "A site built to fit phone screens"),
  speed_lab_fair: info("speed"),
  speed_no_field_data: info("speed"),
  // §5.2 (the speed service's SEO score is information)
  no_title: lack("search", "A page title that names the business and what it does"),
  no_description: lack("search", "A search description for the home page"),
  not_indexable: lack("search", "A home page that search engines may list"),
  no_local_data: lack("search", "Business name, address and phone marked up for search engines"),
  phone_not_on_site: lack("search", "The main phone number on every page"),
  seo_score: info("search"),
  // §5.3
  not_named_in_answers: lack("answers", "Clear pages about each service and the area served, so assistants can name the business"),
  no_faq: lack("answers", "A page that answers the questions customers ask most"),
  // §5.4
  no_online_booking: lack("booking", "A way to book online, any hour", 3),
  no_web_form: lack("booking", "A short contact form on the site"),
  no_chat_or_text: lack("booking", "A way to send a message or a text from the site"),
  after_hours_not_answered: lack("booking", ANSWERED, 4),
  // §5.5
  call_not_answered: lack("response", ANSWERED, 4),
  no_callback: lack("response", "Every missed call returned the same day", 4),
  text_no_reply: lack("response", "Every text answered within minutes", 4),
  text_slow_reply: lack("response", "Every text answered within minutes"),
  // §5.6
  reviews_unreplied: lack("reviews", "Ask every customer for a review and reply to each one", 4),
  reviews_stale: lack("reviews", "Ask every customer for a review and reply to each one"),
  reviews_fewer_than_nearby: live(lack("reviews", "Ask every customer for a review and reply to each one")),
  // §5.7 ("Not on Google" is the person's observation, so it is stored; the rest come from live Google data)
  profile_not_found: lack("profile", "A Google Business Profile with hours, website and phone"),
  profile_no_hours: live(lack("profile", "Opening hours on the Google listing")),
  profile_no_website: live(lack("profile", "The website on the Google listing")),
  profile_phone_mismatch: live(lack("profile", "The same phone number on the site and the Google listing")),
  profile_not_operational: live(lack("profile", "A Google listing that shows the business as open")),
  // §5.8 (information only)
  ads_running: info("ads"),
  no_ads_seen: info("ads"),
  // §5.9
  social_inactive: lack("social", "Regular posts on the profiles the site links to"),
  no_social_links: info("social"),
  // §5.11
  tool_seen: info("tools"),
  // §5.12 (a lack only when the pack lists the offer)
  no_prices_shown: lack("offers", "Prices or price ranges on the site"),
  no_financing_shown: lack("offers", "Financing options explained on the site"),
  no_membership_shown: lack("offers", "A membership or plan explained on the site"),
  // §5.13 (HSTS missing alone, no redirect to https and mixed content are information)
  no_https: lack("basics", "A secure (https) site"),
  certificate_problem: lack("basics", "A valid security certificate"),
  no_privacy_policy: lack("basics", "A privacy policy linked from every page, which text-message registration also needs"),
  accessibility_low: lack("basics", "A site that more people can use, checked against common accessibility problems"),
  no_hsts: info("basics"),
  no_https_redirect: info("basics"),
  mixed_content: info("basics"),
  accessibility_score: info("basics"),
  // the pages read show almost no text without scripts, or none was read in full: nothing was judged missing (review I1, M5)
  site_not_readable: info("basics"),
} satisfies Record<string, FindingDef>;

export type FindingKey = keyof typeof FINDINGS;

export const isFindingKey = (key: string): key is FindingKey => Object.hasOwn(FINDINGS, key);

// What a check found, before it is stored (spec §4.4, §11). Every number is labelled (spec §3 rule 5): "observed" is what the site, a
// service or a person showed on a date. A finding's key is a FindingKey, or one of the pack's signal keys for the industry check.
export type AuditValue = { value: number; unit: "score" | "ms" | "ratio" | "count"; kind: "observed" };
export type DraftEvidence =
  | { kind: "page"; url: string; quote?: string; captured_at: string }
  | { kind: "pages_read"; pages: string[]; captured_at: string }
  | { kind: "api"; service: string; url: string; fields: string[]; captured_at: string }
  // an assistant's answer (Task 11), internal only: the question, an excerpt and the pages it cited
  | { kind: "quote"; question: string; excerpt: string; cited: string[]; captured_at: string };
// `tool` only on tool_seen: the tool's name stays here, out of the sentence (the claims check refuses some tool names, spec Decision 3).
// Task AU-1 (spec §8.1): an item's three states on its lack key: `ok` (Found), `lack` (Gap) and `unsure` (the reader could not answer, "Still
// to check"); each carries evidence (BA014, BA005). `met_by: "booking"` on a twin signal whose state comes from book online (§5.6).
export type DraftFinding = {
  check_key: CheckKey;
  key: string;
  kind: "lack" | "ok" | "info" | "unsure";
  severity: number;
  sentence: string;
  values: AuditValue[];
  evidence: DraftEvidence[];
  tool?: { name: string; catalog: string | null; kind: Fingerprint["kind"]; host_or_link: string };
  met_by?: "booking";
};

// A generic finding as its registry entry says, with its sentence, values and evidence.
export const draft = (key: FindingKey, sentence: string, evidence: DraftEvidence[], values: AuditValue[] = []): DraftFinding => {
  const def: FindingDef = FINDINGS[key];
  return { check_key: def.check, key, kind: def.kind, severity: def.severity, sentence, values, evidence };
};

/**
 * A lack key's Found (`ok`) or still-to-check (`unsure`) form (§8.1), with the lack's severity (fix round 1, I2, EN628): severity is how much
 * the item matters, whatever its state, so a person's No or "It is not there" ranks like the gap it becomes.
 */
export const draftAs = (kind: "ok" | "unsure", key: FindingKey, sentence: string, evidence: DraftEvidence[], values: AuditValue[] = []): DraftFinding => {
  const def: FindingDef = FINDINGS[key];
  if (def.kind !== "lack") throw new Error(`${key} is not a lack, so it has no ${kind} form`);
  return { check_key: def.check, key, kind, severity: def.severity, sentence, values, evidence };
};
