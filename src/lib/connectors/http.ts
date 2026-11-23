// The one door to a provider's HTTP API. A failure leaves as a ProviderError holding a code and a status, never the URL, a header, a body
// or the underlying error (they carry phone numbers, tokens and host names). Callers log the code.
import { ProviderError, RETRY_TOTAL_MS } from "@/lib/automation/errors";

const ERROR_BODY_MAX = 16 * 1024;
// A code from mapError must look like one, so a body string can never become the error.
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
// Failures that happen before any byte of the request is sent (so a retry cannot double it). Node puts them on the error's cause.
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
// ponytail: only the IMF-fixdate form of an HTTP date ("Sun, 06 Nov 1994 08:49:37 GMT"), which every provider sends; the obsolete forms read as no header.
const HTTP_DATE = /^[A-Za-z]{3}, \d{1,2} [A-Za-z]{3} \d{4} \d\d:\d\d:\d\d GMT$/;

export type ProviderFetchOptions = {
  timeoutMs?: number; // default 10_000
  deadline?: number; // epoch ms the whole call must end by; the shorter of the two limits applies
  mapError?: (status: number, body: unknown) => string | null; // a provider's own code from its error body, e.g. "TWILIO_21610"
  fetchImpl?: typeof fetch;
};

export async function providerFetch(provider: string, url: string, init: RequestInit, opts: ProviderFetchOptions = {}): Promise<Response> {
  const tag = provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const budget = Math.min(opts.timeoutMs ?? 10_000, opts.deadline === undefined ? Infinity : opts.deadline - Date.now());
  // Out of time before sending anything: nothing reached the provider, so a retry is safe.
  if (!(budget > 0)) throw new ProviderError(`${tag}_TIMEOUT`, null, false, null);

  const timeout = AbortSignal.timeout(budget);
  let response: Response;
  try {
    response = await (opts.fetchImpl ?? fetch)(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new ProviderError(`${tag}_TIMEOUT`, null, true, null);
    if (notSent(error)) throw new ProviderError(`${tag}_UNREACHABLE`, null, false, null);
    throw new ProviderError(`${tag}_NETWORK`, null, true, null); // it may have got through: reached
  }
  if (response.ok) return response;

  const status = response.status;
  const body = await readBody(response);
  let mapped: string | null = null;
  try {
    mapped = opts.mapError?.(status, body) ?? null;
  } catch {
    // a broken mapper must not hide the failure
  }
  throw new ProviderError(mapped !== null && CODE.test(mapped) ? mapped : `${tag}_HTTP_${status}`, status, true, retryAfterMs(response.headers.get("retry-after")));
}

// The error or something under its cause (an AggregateError holds one per address tried) carries a "never sent" code.
export function notSent(error: unknown, depth = 0): boolean {
  if (typeof error !== "object" || error === null || depth > 3) return false;
  const { code, cause, errors } = error as { code?: unknown; cause?: unknown; errors?: unknown };
  if (typeof code === "string" && NOT_SENT.has(code)) return true;
  return [cause, ...(Array.isArray(errors) ? errors : [])].some((inner) => notSent(inner, depth + 1));
}

// At most 16 KB, as JSON when it parses, else as text; null when empty or unreadable.
async function readBody(response: Response): Promise<unknown> {
  try {
    const reader = response.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    while (size < ERROR_BODY_MAX) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, ERROR_BODY_MAX - size); // one chunk can be larger than what is left
      size += part.length;
      text += decoder.decode(part, { stream: true });
    }
    text += decoder.decode();
    void reader.cancel().catch(() => {});
    if (text === "") return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  } catch {
    return null;
  }
}

// Seconds ("7") or an HTTP date, as a finite number of ms of at most `maxMs` (72 h, RETRY_TOTAL_MS, unless the caller keeps longer ones: the
// grant page monitor's robots hold, Task 50 ruling T50-c); null for anything else, a date that does not exist ("31 Zzz") and a number too long
// to be finite.
export function retryAfterMs(header: string | null, maxMs = RETRY_TOTAL_MS): number | null {
  const value = header?.trim() ?? "";
  const ms = /^\d+$/.test(value) ? Number(value) * 1_000 : HTTP_DATE.test(value) ? Date.parse(value) - Date.now() : Number.NaN;
  return Number.isFinite(ms) ? Math.min(Math.max(0, ms), maxMs) : null;
}
