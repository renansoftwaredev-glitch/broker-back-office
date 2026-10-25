// Task 5's private.redact_text in TypeScript, for values that leave or are kept outside messages (an outbound webhook's values, a webhook
// lead's consent evidence). No server imports, so the webhook route, the executor and the tests share it.
import type { Json } from "@/lib/database.types";
import { findSensitive, stripSensitive } from "@/lib/funding/sensitive";
import { fold } from "@/lib/proposals/modules";

// The same patterns in the same order: document, proposal, signing (Task 84a), invoice (Task 34a), estimate (Task 36), unsubscribe and review link tokens (with a scheme, without one, or with %2F for
// a slash, also encoded again as %252F and so on, Task 92-3, C120; an unsubscribe or review token is "<ids>.<tag>", links.ts, EN95), the pay
// link ("<body>.<tag>", EN233), then SSNs and card numbers (F's stripSensitive, the
// TypeScript twin of private.mask_sensitive). A bare link's host is at most 253 characters (fix round 1, m2: a long value with no space is
// then read in linear time). The numbers are looked for in the folded text (EN41,
// as messages are checked): fullwidth digits, en-dashes or hidden zero-width characters are the same number to whoever reads it. A value
// with no such number stays as it was.
// Task 92-12 (C127): a link's part between its scheme and its marker is at most 255 characters (the most Postgres' regex allows in one
// bound, so the SQL twin is the same). Unbounded, a long run of "http://" with no space was tried again from every "http://" to the end
// (1.1 s on 49 KB). Every pattern ends in a 43-character tag, so a value with no such run skips them all.
// ponytail: 255 is the ceiling (Postgres' largest bound); a longer part before the marker falls to the bare pattern, which still drops the tag.
const TAG = /[A-Za-z0-9_-]{43}/;
const LINKS: [RegExp, string][] = [
  [/https?:\/\/\S{0,255}\/d\/[A-Za-z0-9_-]{43}/gi, "[document link]"],
  [/https?:\/\/\S{0,255}\/p\/[A-Za-z0-9_-]{43}/gi, "[proposal link]"],
  [/https?:\/\/\S{0,255}\/s\/[A-Za-z0-9_-]{43}/gi, "[signing link]"],
  [/https?:\/\/\S{0,255}\/i\/[A-Za-z0-9_-]{43}/gi, "[invoice link]"], // Task 34a
  [/https?:\/\/\S{0,255}\/e\/[A-Za-z0-9_-]{43}/gi, "[estimate link]"], // Task 36
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)d(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[document link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)p(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[proposal link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)s(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[signing link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)i(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[invoice link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)e(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[estimate link]"],
  [/https?:\/\/\S{0,255}\/u\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}/gi, "[unsubscribe link]"],
  [/https?:\/\/\S{0,255}\/r\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}/gi, "[review link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)u(?:\/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}/gi, "[unsubscribe link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)r(?:\/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}/gi, "[review link]"],
  [/https?:\/\/\S{0,255}\/pay\/[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{43}/gi, "[payment link]"], // Task 41's pay page (EN233)
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)pay(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{43}/gi, "[payment link]"],
  // Task R5b-2 fix round 1 (R1): the booking page's confirmation link and R5b-3's one-time booking link (the slugs "confirm" and "t" are
  // reserved, so no calendar's public link /b/<client>/<calendar> is one of these)
  [/https?:\/\/\S{0,255}\/b\/confirm\/[A-Za-z0-9_-]{43}/gi, "[confirmation link]"],
  [/https?:\/\/\S{0,255}\/b\/t\/[A-Za-z0-9_-]{43}/gi, "[booking link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)b(?:\/|%(?:25)*2f)confirm(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[confirmation link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)b(?:\/|%(?:25)*2f)t(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[booking link]"],
  // Task R5b-3: a booking's reschedule and cancel links (the slugs "reschedule" and "cancel" are kept too)
  [/https?:\/\/\S{0,255}\/b\/reschedule\/[A-Za-z0-9_-]{43}/gi, "[reschedule link]"],
  [/https?:\/\/\S{0,255}\/b\/cancel\/[A-Za-z0-9_-]{43}/gi, "[cancel link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)b(?:\/|%(?:25)*2f)reschedule(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[reschedule link]"],
  [/[^\s/]{0,253}(?:\/|%(?:25)*2f)b(?:\/|%(?:25)*2f)cancel(?:\/|%(?:25)*2f)[A-Za-z0-9_-]{43}/gi, "[cancel link]"],
];

export function redact(value: Json): Json {
  if (typeof value === "string") {
    const text = TAG.test(value) ? LINKS.reduce((out, [pattern, words]) => out.replace(pattern, words), value) : value;
    const folded = fold(text);
    return findSensitive(folded) ? stripSensitive(folded).text : text;
  }
  if (Array.isArray(value)) return value.map(redact);
  return value;
}
