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
