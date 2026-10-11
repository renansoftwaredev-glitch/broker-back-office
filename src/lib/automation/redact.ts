// Task 5's private.redact_text in TypeScript, for values that leave or are kept outside messages (an outbound webhook's values, a webhook
// lead's consent evidence). No server imports, so the webhook route, the executor and the tests share it.
import type { Json } from "@/lib/database.types";
import { findSensitive, stripSensitive } from "@/lib/funding/sensitive";
import { fold } from "@/lib/proposals/modules";

// The same patterns in the same order: document and proposal link tokens (with a scheme, without one, or with %2F for a slash), then SSNs
// and card numbers (F's stripSensitive, the TypeScript twin of private.mask_sensitive). The numbers are looked for in the folded text (EN41,
// as messages are checked): fullwidth digits, en-dashes or hidden zero-width characters are the same number to whoever reads it. A value
// with no such number stays as it was.
const LINKS: [RegExp, string][] = [
  [/https?:\/\/\S*\/d\/[A-Za-z0-9_-]{43}/gi, "[document link]"],
  [/https?:\/\/\S*\/p\/[A-Za-z0-9_-]{43}/gi, "[proposal link]"],
  [/[^\s/]*(?:\/|%2f)d(?:\/|%2f)[A-Za-z0-9_-]{43}/gi, "[document link]"],
  [/[^\s/]*(?:\/|%2f)p(?:\/|%2f)[A-Za-z0-9_-]{43}/gi, "[proposal link]"],
];

export function redact(value: Json): Json {
  if (typeof value === "string") {
    const text = LINKS.reduce((out, [pattern, words]) => out.replace(pattern, words), value);
    const folded = fold(text);
    return findSensitive(folded) ? stripSensitive(folded).text : text;
  }
  if (Array.isArray(value)) return value.map(redact);
  return value;
}
