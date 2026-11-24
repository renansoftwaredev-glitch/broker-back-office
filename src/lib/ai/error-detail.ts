// Task FW-f (WL2's plan notes: 16 calls refused with HTTP 400, and only the code was kept): why a writer call failed, as its run keeps it
// (grant_writing_runs.error_type and error_message, migration 20261120003600). The API error's own type and message when the API answered;
// the SDK's error name and message when no answer came back; nothing for a failure that is not an API failure (a refusal or an unreadable
// answer has no cause). The message is scrubbed first: a key, a bearer token and a header's value are taken out, and so is any run of the
// request's own text it quotes (the system prompt or the data, as sent or with its "<" escaped as runAiStructured sends it), so no
// customer record reaches the run. Pure.
import { APIError } from "@anthropic-ai/sdk";

export type RunErrorDetail = { type: string; message: string };
export const ERROR_TYPE_MAX = 100; // the run's column checks, counted in code points as SQL's char_length counts
export const ERROR_MESSAGE_MAX = 500;
const QUOTE_MIN = 24; // characters of the request's text a message may hold before they count as quoted text

const cutTo = (text: string, max: number) => Array.from(text).slice(0, max).join("");

// every run of at least QUOTE_MIN characters that one of the sent texts holds, as one "[request text]"
function withoutSent(text: string, sent: readonly string[]): string {
  const held = (s: string) => sent.some((t) => t.includes(s));
  let out = "";
  for (let i = 0; i < text.length;) {
    if (i + QUOTE_MIN > text.length || !held(text.slice(i, i + QUOTE_MIN))) {
      out += text[i++];
      continue;
    }
    let end = i + QUOTE_MIN;
    while (end < text.length && held(text.slice(i, end + 1))) end++;
    out += "[request text]";
    i = end;
  }
  return out;
}

function scrub(message: string, sent: readonly string[]): string {
  const plain = cutTo(message, 2_000).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/ {2,}/g, " ").trim();
  const texts = sent.flatMap((s) => [s, s.replace(/</g, "\\u003c")]);
  const quoted = withoutSent(plain, texts);
  return cutTo(quoted
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/g, "[key]")
    .replace(/\bBearer\s+[^\s;,]+/gi, "Bearer [token]")
    .replace(/\b(x-api-key|authorization|cookie|set-cookie|anthropic-[a-z-]+)(\s*[:=]\s*)(?!\[|Bearer \[)[^\s;,]+/gi, "$1$2[header]"), ERROR_MESSAGE_MAX);
}

/** The scrubbed type and message of a failed call's cause (AiError.cause), or null when it is not an API failure. `sent`: the call's texts. */
export function errorDetailOf(cause: unknown, sent: readonly string[]): RunErrorDetail | null {
  if (!(cause instanceof APIError)) return null;
  const body = (cause.error as { error?: { type?: unknown; message?: unknown } } | undefined)?.error;
  const answered = cause.status !== undefined && typeof body?.message === "string";
  const type = answered ? body?.type : cause.constructor.name;
  return {
    type: typeof type === "string" && /^[A-Za-z][A-Za-z0-9_]*$/.test(type) ? cutTo(type, ERROR_TYPE_MAX) : "unknown",
    message: scrub(answered ? (body!.message as string) : cause.message, sent) || "(none)", // the column holds 1 to 500 characters
  };
}
