// The audit's own numbers. Each is ours [A] unless a source is named, and the report words an [A] one as "our threshold" (spec §3 rule 5).
// Later tasks add theirs here.

// The reader's product token in robots.txt and its agent string (spec Decision 11).
export const BOT_TOKEN = "TrifectaAuditBot";

// [A] spec §14: a page is cut at 2 MB (a home page is rarely a tenth of that), 10 s per request, 15 pages an audit, a second between
// requests to one site unless its Crawl-delay asks for more, and 3 redirects for a page.
export const READER_MAX_BYTES = 2 * 1024 * 1024;
export const READER_TIMEOUT_MS = 10_000;
export const READER_MAX_PAGES = 15;
export const READER_MAX_REDIRECTS = 3;
export const READER_MIN_GAP_MS = 1_000;

// RFC 9309 (https://www.rfc-editor.org/rfc/rfc9309.html, read 2026-10-22): parse at least 500 KiB (§2.5), and follow at least five
// consecutive redirects for robots.txt (§2.3.1.2).
export const ROBOTS_MAX_BYTES = 500 * 1024;
export const ROBOTS_MAX_REDIRECTS = 5;

// [A] review M5 and re-review Minor B: a page read in full that holds fewer visible characters than this was built by scripts the reader
// does not run (a page that "needs a browser"), so nothing is judged missing from it. A real home page holds far more; a script shell far less.
export const READABLE_TEXT_MIN = 100;

// [A] spec §5.13 and Decision 8: a Google accessibility score under 90 is a gap, worded as our threshold.
export const ACCESSIBILITY_MIN = 90;

// [A] spec §12 and Decision 5 (the "5 choices" of 2026-10-12): at most 200 audits a month per agency (BA003, business_audit_start; a
// deleted audit still counts, fix round 1 M8), about $40 to $70 a month at list prices in the worst case (refresh §4).
export const AUDIT_MONTHLY_CAP = 200;
// [M-set] lead engine spec, Ruling EN414 point 6: at most 1,000 light audits a month per agency (BA008, business_audit_light_start), apart from
// the 200 full ones.
export const AUDIT_LIGHT_MONTHLY_CAP = 1000;
// [A] spec §4.3: the after-hours test call is due at the next 7:30 pm in the account's time zone, tomorrow's when the audit starts after it
// (the tester checks the business's own hours first),
// and a missed test call is checked for a call back 48 hours later (OB's example). Both in business_audit_start and _test_log.
export const AFTER_HOURS_CALL_LOCAL = "19:30";
export const CALLBACK_WINDOW_HOURS = 48;

// [A] spec §5.5, §5.6, §5.9 (Audit Task 10): a text's first reply after an hour is slow; fewer than half of the 10 newest reviews with an
// owner reply is a gap; a newest review older than 90 days, or a linked profile with no post in 30 days, is stale. Each reads in the
// report as what was seen, never as a rate.
export const TEXT_SLOW_MINUTES = 60;
export const REVIEWS_REPLY_SHARE_MIN = 0.5;
export const REVIEWS_STALE_DAYS = 90;
export const SOCIAL_INACTIVE_DAYS = 30;

// [A] spec §9 and §11 (Audit Task 15): screenshots and quotes older than 13 months leave (the engine keeps run logs 13 months, EN Decision
// 5), and outbound checks a gap again before quoting it once it was measured more than 30 days ago (OB's own assumption). The migration
// business_audit_contract holds the same numbers in SQL (business_audit_retention, business_audit_findings_for_company).
export const RETENTION_MONTHS = 13;
export const FINDING_RECHECK_DAYS = 30;
// [A] the worker's runs in this UTC hour remove the evidence files the database listed (audit-evidence-retention lists them at 03:05,
// the client purge at 03:41), up to 200 a call, as the vault's daily run does.
export const RETENTION_HOUR_UTC = 3;
export const REMOVE_BATCH = 200;

// [A] ai-readiness-spec §8.2 (EN564, Renan "I dont actually know", so the cautious band): the share of an owner's weekly hours on a task
// that we assume can run without them. No source measures a done-for-you workflow's share of a small business's office hours, so the band
// stays at the two published figures nearest to it. Low: the St. Louis Fed, "Generative AI, Productivity and the Future of Work"
// (2025-10-08): users reported saving 5.4% of their work hours (self-reported; rounded down). High: Brynjolfsson, Li and Raymond,
// "Generative AI at Work", QJE 140(2), 2025: 15% more issues resolved per hour, so the same work takes 1 - 1 / 1.15 = 13.0% less time
// [computed]. Both measure help to a person, not work that runs on its own, so 5% is a floor. Page 2 cites neither (I1: both names hold
// "AI", and an assumption is never cited, PG5); it reads "our assumed share of 5% to 13%". Carry C353: measured shares from the first 5-10
// clients' Results pages replace these.
export const READINESS_SHARE_LOW = 0.05;
export const READINESS_SHARE_HIGH = 0.13;
// [A] spec §9.2: a task's build time is 2 weeks when its workflows all come from templates and need no unbuilt part, 4 with any custom
// build; otherwise its longest chain of unbuilt parts plus 2 weeks of this business's setup, never below 4. A window holds the tasks whose
// upper build weeks are at most 4.3, 8.6 or 12.9 [computed: 30, 60 and 90 days / 7, to one decimal]; more is after 90 days.
export const READINESS_BUILD_WEEKS = { template: 2, custom: 4, setup: 2, least_with_parts: 4 } as const;
export const READINESS_WINDOW_WEEKS = [4.3, 8.6, 12.9] as const;
// [A] spec §9.3, §9.4 (I8, so page 2 fits one Letter page): Before we start prints up to 4 fix sentences, the plan up to 6 task lines in all
// windows together, and up to 3 lines are marked Start here. AR-4b fix round 1 (I1): the longest page 2 printed on two sheets at 6 and 8,
// so §10.1's cut order took step 2 (Before we start caps at 4) and step 4 (plan lines cap at 6); its e2e is tests/e2e/readiness-page.spec.ts.
export const READINESS_SETUP_CAP = 4;
export const READINESS_PLAN_CAP = 6;
export const READINESS_QUICK_WINS = 3;
