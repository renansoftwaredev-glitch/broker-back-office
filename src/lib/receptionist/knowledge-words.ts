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
// Fix round 1 (EN537, I2): the knowledge reader waits at most this long for a site's Crawl-delay [A], so a slow site's page fits a run's window
// (robots.txt, the wait, the page) and is read, not deferred forever; the audit's reader waits as long as a site asks
export const KNOWLEDGE_MAX_CRAWL_DELAY_MS = 30_000;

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
// Fix round 1 (EN537, m7): what Remove does (each call reads the knowledge once, at its start)
export const REMOVE_WORDS = "The receptionist stops using it from its next call; a call already going on keeps it until it ends. This can't be undone.";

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
  KNOWLEDGE_SAVE_FAILED: "The page's text couldn't be saved.", // fix round 1 (I2): a text the database refused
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

// Task RXc-2 (spec §8.6, §17): the gaps list on the Knowledge screen. Where a question was last asked (receptionist_gaps.source), how many of
// the open ones are shown [A], and what Dismiss does.
export type GapSource = "voice" | "autopilot" | "chat";
export const GAP_SOURCE_WORDS: Record<GapSource, string> = { voice: "on a call", autopilot: "by text", chat: "in chat" };
export const GAPS_SHOWN = 50; // [A] the most asked first
// Fix round 1 (EN542 m6): a dismissed row goes with the call or text it was last asked in (an erase, a purge, the contact deleted), and the
// next ask opens it again
export const dismissWords = (question: string) =>
  `"${question}" leaves this list until it is asked again after the call or text it was last asked in is deleted.`;
// Fix round 1 (EN542 decision 1, §8.6, §15.1): a new gap makes the client's one open task (the gap writer's definer, this engine key,
// words-free); on My tasks it opens the gaps here
export const GAP_TASK_KEY = "receptionist_gaps";
export const gapTaskLink = (engineKey: string | null, clientId: number) =>
  engineKey === GAP_TASK_KEY ? `/clients/${clientId}/settings/receptionist-knowledge#knowledge-gaps` : null;
