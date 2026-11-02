// Task RXc-1 (spec rx-receptionist-spec.md §8.6, §15.4, §16.1): the knowledge base's limits and words. The database holds the same numbers
// (20261102150845_receptionist_knowledge.sql); tests/unit/receptionist/knowledge.test.ts keeps them equal. Pure, so the Knowledge screen
// imports it.

export const KNOWLEDGE_BUDGET = 60_000; // [A] §8.6: about 15,000 tokens, far under the model's 100,000-token price step
export const PAGE_CHARS = 3_000; // [A] §8.6: what is kept of one page
export const PAGES_MAX = 20; // [A] §8.6
export const QUESTION_MAX = 300; // [A]
export const ANSWER_MAX = 600; // [A] §8.6
export const NOTE_MAX = 2_000; // [A]
export const TITLE_MAX = 120; // [A]

export type KnowledgeKind = "page" | "faq" | "note";
export type KnowledgeStatus = "active" | "off" | "failed";
export const REFRESH_CHOICES = [
  { key: "weekly", label: "Every week" },
  { key: "monthly", label: "Every month" },
  { key: "never", label: "Never" },
] as const;
export type Refresh = (typeof REFRESH_CHOICES)[number]["key"];

/** "45 minutes", "1 hour", "1 hour 30 minutes", "2 hours". */
export function lengthWords(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours === 0 ? "" : `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const m = rest === 0 ? "" : `${rest} ${rest === 1 ? "minute" : "minutes"}`;
  return [h, m].filter(Boolean).join(" ");
}

// How a calendar's visit happens (calendars.location_kind).
const VISIT_WORDS: Record<string, string> = { in_person: "in person", phone: "by phone", video: "by video", customer_address: "at the customer's address" };
export const visitWords = (kind: string) => VISIT_WORDS[kind] ?? "in person";

export const STATUS_WORDS: Record<KnowledgeStatus, string> = { active: "On", off: "Off", failed: "Can't be read" };

// Why a page could not be read (the reader's codes, an HTTP answer, or ours), in the client's words.
const READ_WORDS: Record<string, string> = {
  READER_URL_REFUSED: "That address can't be read. Use the page's full web address.",
  READER_ADDRESS_REFUSED: "That address points to a private network, so it isn't read.",
  READER_TIMEOUT: "The site took too long to answer.",
  READER_NOT_HTML: "That address isn't a web page.",
  READER_REDIRECT_REFUSED: "That page sends visitors to another site, so it isn't read.",
  READER_CERTIFICATE: "The site's security certificate isn't valid.",
  READER_UNREACHABLE: "The site couldn't be reached.",
  READER_PLATFORM_REFUSED: "Only pages on your own website can be added.",
  READER_DEFERRED: "The site asks readers to wait between pages. Try again in a minute.",
  ROBOTS_DISALLOWED: "The site's robots.txt file asks readers to stay off this page.",
  ROBOTS_UNREADABLE: "The site's robots.txt file couldn't be read, so the page isn't read.",
  KNOWLEDGE_EMPTY: "Nothing on the page could be used: it has no text, or every line holds a price, link or promise.",
  RC010: "The knowledge base is full. Remove something first.",
};

/** A failed read's words: "The page wasn't found." for a 404, the site's error number for another HTTP answer. */
export function readFailureWords(code: string): string {
  const status = /^READER_HTTP_(\d{3})$/.exec(code)?.[1];
  if (status === "404" || status === "410") return "The page wasn't found.";
  if (status) return `The site answered with an error (${status}).`;
  return READ_WORDS[code] ?? "The page couldn't be read.";
}
