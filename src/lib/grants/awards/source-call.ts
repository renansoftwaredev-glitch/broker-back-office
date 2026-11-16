// One request to a keyless award source (USAspending, NIH RePORTER, NSF Award Search; Phase 3 Tasks 11 and 12), moved here from
// usaspending.ts so the three share it: the parsed JSON body of a 200 answer. 429, 5xx and network failures are retried at most 3 times
// within the caller's deadline (retryWait), never sooner than a second after the failed request (ruling T11-d). A body read in full that is
// not JSON is a shape change, never retried; any other status is providerFetch's ProviderError (code and status only). Never follows a
// redirect, never caches. With `pace`, no request starts within a second of the last one that client started, calls that overlap included.
import { ProviderError } from "@/lib/automation/errors";
import { providerFetch, type ProviderFetchOptions } from "@/lib/connectors/http";
import { retryWait } from "@/lib/grants/connectors/grants-gov-legacy";

const MIN_GAP_MS = 1_000; // a retry is a request too: at most 1 a second

/** A client's own second: the earliest time (epoch ms) its next request may start. */
export type Pace = { next: number };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function callSource(provider: string, url: string, init: RequestInit, opts: {
  timeoutMs: number; deadline?: number; fetchImpl?: typeof fetch; mapError?: ProviderFetchOptions["mapError"]; pace?: Pace;
}): Promise<unknown> {
  const tag = provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_"); // providerFetch's tag for the same name
  const { deadline, pace } = opts;
  for (let attempt = 0; ; attempt++) {
    if (pace) {
      const start = Math.max(Date.now(), pace.next);
      // out of time before the request may start: nothing was sent
      if (deadline !== undefined && start >= deadline) throw new ProviderError(`${tag}_TIMEOUT`, null, false, null);
      pace.next = start + MIN_GAP_MS; // the slot is taken before the wait, so calls that overlap each wait their own turn
      if (start > Date.now()) await sleep(start - Date.now());
    }
    try {
      const response = await providerFetch(provider, url, { ...init, cache: "no-store", redirect: "error" }, {
        timeoutMs: opts.timeoutMs, deadline, fetchImpl: opts.fetchImpl, mapError: opts.mapError,
      });
      // a body that stops part-way (a timeout or a reset connection) is a network failure like any other, never a shape change
      const received = await response.text().catch((error: unknown) => {
        const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new ProviderError(timedOut ? `${tag}_TIMEOUT` : `${tag}_NETWORK`, null, true, null);
      });
      try {
        return JSON.parse(received);
      } catch {
        throw new ProviderError(`${tag}_SHAPE`, response.status, true, null); // read in full but not JSON: a shape change
      }
    } catch (error) {
      // null for a shape change (a 200) and for a 404 or any other 4xx but 429; at least a second, a Retry-After of 0 included (spec §5.1)
      const wait = retryWait(error, attempt, deadline);
      const gap = wait === null ? null : Math.max(wait, MIN_GAP_MS);
      if (gap === null || (deadline !== undefined && Date.now() + gap >= deadline)) throw error;
      await sleep(gap);
    }
  }
}
