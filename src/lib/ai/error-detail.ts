// Task FW-f (WL2's plan notes: 16 calls refused with HTTP 400, and only the code was kept): why a writer call failed, as its run keeps it
// (grant_writing_runs.error_type and error_message, migration 20261124100540). Fix round 1 (review I3, M3):
//  * the API error's own type and message only when they come from the API's answer: an APIError with a status and a parsed error object
//    ({ error: { type, message } }); a type that is not a plain word is named by the error's class instead;
//  * any other SDK failure (no answer, a time-out, a cancelled call, a body that is not the API's JSON): a fixed name, found with
//    instanceof (a production build may shorten a class's own name), and no message;
//  * anything that is not an SDK failure (a refusal or an unreadable answer has no cause): nothing.
// A message is scrubbed so it holds no part of the request: every quoted span and every {...} or [...] span goes, and so does every run of
// words the system prompt or the data holds (8 characters or more: two words or more, or one with a capital letter or a digit, so the
// API's own lowercase words stay), each compared with its whitespace made single and JSON's escapes undone; then anything that looks like
// a credential, a header's or cookie's value, an email address, a phone number or an ID number (EIN, SSN, card) goes. Cut to 500. Pure.
import { stripSensitive } from "@/lib/funding/sensitive";
import { EMAIL, PHONE } from "./link-like";
// final merge (AIO-1): the SDK's error classes come from step.ts, the one file that loads the SDK
import {
  APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError, AuthenticationError, BadRequestError, ConflictError,
  InternalServerError, NotFoundError, PermissionDeniedError, RateLimitError, UnprocessableEntityError,
} from "./step";

export type RunErrorDetail = { type: string; message: string | null };
export const ERROR_TYPE_MAX = 100; // the run's column checks, counted in code points as SQL's char_length counts
export const ERROR_MESSAGE_MAX = 500;
const RUN_MIN = 8; // characters of a run of the request's words that count as quoted text
const GONE = "\u0001"; // a removed span while the scrub runs (control characters are gone by then); "[request text]" at the end

// most specific first: a time-out is a connection error, and every status class is an APIError
const NAMES: [new (...args: never[]) => APIError, string][] = [
  [APIConnectionTimeoutError, "APIConnectionTimeoutError"], [APIConnectionError, "APIConnectionError"], [APIUserAbortError, "APIUserAbortError"],
  [BadRequestError, "BadRequestError"], [AuthenticationError, "AuthenticationError"], [PermissionDeniedError, "PermissionDeniedError"],
  [NotFoundError, "NotFoundError"], [ConflictError, "ConflictError"], [UnprocessableEntityError, "UnprocessableEntityError"],
  [RateLimitError, "RateLimitError"], [InternalServerError, "InternalServerError"],
];
const nameOf = (error: APIError) => NAMES.find(([kind]) => error instanceof kind)?.[1] ?? "APIError";

const cutTo = (text: string, max: number) => Array.from(text).slice(0, max).join("");
// whitespace made single and JSON's escapes undone, so an echo matches what was sent however it was written
const plain = (text: string) =>
  text.replace(/\\u003c/gi, "<").replace(/\\[nrt]/g, " ").replace(/\\(["\\/])/g, "$1").replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();

// every quoted span and every {...} or [...] span (innermost first; one left open takes the rest of the message)
function withoutSpans(text: string): string {
  let out = text.replace(/"[^"]*"|`[^`]*`|(?<![\p{L}\p{N}])'[^']*'(?![\p{L}\p{N}])/gu, ` ${GONE} `);
  for (let before = ""; before !== out;) {
    before = out;
    out = out.replace(/\{[^{}]*\}|\[[^[\]]*\]/g, ` ${GONE} `);
  }
  return out.replace(/["`{[].*$/, ` ${GONE}`); // no line breaks are left (plain)
}

// every run of words the sent texts hold, of RUN_MIN characters or more, that is two words or more or holds a capital letter or a digit
function withoutSent(text: string, sent: readonly string[]): string {
  const held = (run: string) => sent.some((t) => t.includes(run));
  const words = text.split(" ").filter((w) => w !== "");
  const out: string[] = [];
  for (let i = 0; i < words.length;) {
    let end = i;
    while (end < words.length && words[end] !== GONE && held(words.slice(i, end + 1).join(" "))) end++;
    const run = words.slice(i, end).join(" ");
    if (run.length >= RUN_MIN && (end - i > 1 || /[\p{Lu}\p{N}]/u.test(run))) {
      out.push(GONE);
      i = end;
    } else out.push(words[i++]!);
  }
  return out.join(" ");
}

function scrub(message: string, sent: readonly string[]): string {
  const texts = sent.map(plain);
  const quoted = withoutSent(withoutSpans(plain(cutTo(message, 2_000))), texts);
  const scrubbed = stripSensitive(quoted
    .replace(/\bsk-ant-[\w-]+/g, "[key]")
    .replace(/\b(Bearer|Basic|Digest|Token)\s+[^\s,;]+/gi, "$1 [credential]")
    .replace(/\b(x-api-key|api[-_]key|proxy-authorization|authorization|set-cookie|cookie|anthropic-[a-z-]+)\s*[:=][^,]*/gi, "$1: [header]")
    .replace(EMAIL, "[email]")
    .replace(PHONE, (m) => (/[\s().+\-‐-―]/.test(m) && !/^\d{4}-\d{2}-\d{2}$/.test(m) ? "[number]" : m))
    .replace(/\b\d{2}[- ]\d{7}\b/g, "[number]"), "[number]").text;
  return cutTo(scrubbed.replace(new RegExp(`${GONE}(?:\\s*${GONE})*`, "g"), "[request text]").replace(/ {2,}/g, " ").trim(), ERROR_MESSAGE_MAX);
}

/** The scrubbed type and message of a failed call's cause (AiError.cause), or null when it is not an SDK failure. `sent`: the call's texts. */
export function errorDetailOf(cause: unknown, sent: readonly string[]): RunErrorDetail | null {
  if (!(cause instanceof APIError)) return null;
  const body = (cause.error as { error?: { type?: unknown; message?: unknown } } | undefined)?.error;
  if (cause.status === undefined || typeof body?.message !== "string") return { type: nameOf(cause), message: null };
  return {
    type: typeof body.type === "string" && /^[A-Za-z][A-Za-z0-9_]*$/.test(body.type) ? cutTo(body.type, ERROR_TYPE_MAX) : nameOf(cause),
    message: scrub(body.message, sent) || "(none)", // the column holds 1 to 500 characters
  };
}
