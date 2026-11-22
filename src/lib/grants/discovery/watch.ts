// Phase 3 Task 49 (spec §5.7 rules 3 to 5, §15.8; task-49-carries.md carries 2 and 4): what the page monitor (Task 50's watch_page job)
// computes from a page it read: the main text and its hash, its fingerprint, the change flags against the last read, and its own identity
// (off unless GRANT_MONITOR_AGENT_NAME and GRANT_MONITOR_CONTACT_URL are both set). Only hashes, status words and flags are stored (no column
// holds the page's text; ruling T49-a). Pure; nothing here fetches a page.
import { sha256Hex } from "../research/split";
import { sourceText } from "../search";

/** grant_source_checks.flags' and grant_program_details.flags' values, in their order. */
export type WatchFlag = "status_word" | "date_changed" | "amount_changed" | "redirect" | "not_found" | "dns_failure" | "robots_disallow";

/**
 * The words of a page's <main> element, or of the whole page when it has none: one line per paragraph, scripts and styles dropped (the
 * grants' own HTML reader, sourceText). The caller caps the size of what it fetched.
 */
export function mainText(html: string): string {
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase()); // ASCII only, so every index is the same in html
  let start = lower.indexOf("<main");
  while (start >= 0 && /[a-z0-9_-]/.test(lower[start + 5] ?? "")) start = lower.indexOf("<main", start + 1); // <mainframe> is not <main>
  const end = start < 0 ? -1 : lower.lastIndexOf("</main>");
  const region = end > start ? html.slice(start, end + "</main>".length) : html;
  return sourceText(region, region.length).join("\n");
}

/** The SHA-256 (hex) of mainText: a markup, script or menu change leaves it alone. */
export const mainTextHash = (html: string): string => sha256Hex(mainText(html));

// spec §5.7 rule 4's status words, whole words only ("enclosed" is not "closed")
const STATUS = /\b(?:funds\s+exhausted|closed|paused|now\s+open)\b/g;
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DATES = new RegExp(`\\b(?:(?:${MONTH})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4}\\b)?|\\d{1,2}/\\d{1,2}/\\d{2,4}\\b|\\d{4}-\\d{2}-\\d{2}\\b)`, "g");
const AMOUNTS = /\$\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?(?:thousand|million|billion|[kmb])\b)?/g;

// the distinct matches in a text, in lower case with whitespace runs made one space (spaces dropped for an amount: "$ 5" is "$5")
const found = (pattern: RegExp, text: string, gap = " "): Set<string> =>
  new Set([...text.toLowerCase().matchAll(pattern)].map((m) => m[0].replace(/\s+/g, gap)));
const listHash = (tokens: Set<string>) => sha256Hex([...tokens].sort().join("\n")); // no token holds a line break; none is the empty list's hash

/** STATUS's four words as found (grant_watched_pages.last_status_words' check holds the same four). */
export const WATCH_STATUS_WORDS = ["closed", "funds exhausted", "paused", "now open"] as const;
export type WatchStatusWord = (typeof WATCH_STATUS_WORDS)[number];

/**
 * What a check keeps of a page's text instead of the text (ruling T49-a): the SHA-256 (hex) of its sorted, distinct, normalized dates and of
 * its dollar amounts, and the status words on it, in WATCH_STATUS_WORDS' order. grant_source_check_save stores them on the page.
 */
export function watchFingerprint(text: string): { datesHash: string; amountsHash: string; statusWords: WatchStatusWord[] } {
  const words = found(STATUS, text);
  return {
    datesHash: listHash(found(DATES, text)),
    amountsHash: listHash(found(AMOUNTS, text, "")),
    statusWords: WATCH_STATUS_WORDS.filter((w) => words.has(w)),
  };
}

/**
 * The flags a check raises against the last page read (`before`: its stored fingerprint and final URL; null for a page's first read), in
 * WatchFlag's order. Content flags come from a 2xx page only: a status word not in before's (with no earlier read, any status word), a changed
 * dates hash, a changed amounts hash. A new final URL is a redirect; 404 and 410 are not_found. dns_failure and robots_disallow are the job's
 * own, from a fetch that read nothing.
 */
export function changeFlags(
  before: { datesHash: string; amountsHash: string; statusWords: string[]; finalUrl: string } | null,
  after: { text: string; finalUrl: string; httpStatus: number },
): WatchFlag[] {
  const flags: WatchFlag[] = [];
  if (after.httpStatus >= 200 && after.httpStatus < 300) {
    const now = watchFingerprint(after.text);
    if (now.statusWords.some((w) => !before || !before.statusWords.includes(w))) flags.push("status_word");
    if (before && now.datesHash !== before.datesHash) flags.push("date_changed");
    if (before && now.amountsHash !== before.amountsHash) flags.push("amount_changed");
  }
  if (before && after.finalUrl !== before.finalUrl) flags.push("redirect");
  if (after.httpStatus === 404 || after.httpStatus === 410) flags.push("not_found");
  return flags;
}

/** The monitor's user agent, "<name> (+<contact page>)"; null when either setting is unset or blank, and then the monitor is off. */
export function monitorAgent(env: { GRANT_MONITOR_AGENT_NAME?: string; GRANT_MONITOR_CONTACT_URL?: string }): string | null {
  const name = env.GRANT_MONITOR_AGENT_NAME?.trim();
  const contact = env.GRANT_MONITOR_CONTACT_URL?.trim();
  return name && contact ? `${name} (+${contact})` : null;
}
