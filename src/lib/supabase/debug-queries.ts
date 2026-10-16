import { headers } from "next/headers";
import { after } from "next/server";
import { cache } from "react";

// Dev-only query counter (Task 99): with DEBUG_QUERIES=1 under `next dev`, the Supabase round trips of one server render (auth calls
// included) are counted and printed once its response is done. A production build (`next build`, `next start`, Vercel) never wraps fetch.
// Each call is printed with when it started (ms after the first), so calls that wait on each other show as separate waves. Method and path
// only: a query string can carry a searched name or email.
type Env = { DEBUG_QUERIES?: string; NODE_ENV?: string };

// One list per request (cache). Outside a request (a script) after() throws, and nothing is printed.
const requestCalls = cache((): string[] & { start?: number } => {
  const calls: string[] & { start?: number } = [];
  try {
    after(() => console.log(`[queries] ${calls.length} Supabase calls: ${calls.join(", ")}`));
  } catch {}
  return calls;
});

const counted: typeof fetch = (input, init) => {
  const request = input instanceof Request ? input : null;
  const calls = requestCalls();
  calls.start ??= performance.now();
  const at = Math.round(performance.now() - calls.start);
  calls.push(`+${at} ${init?.method ?? request?.method ?? "GET"} ${new URL(request?.url ?? input.toString()).pathname}`);
  return fetch(input, init);
};

/** The fetch for a Supabase client: the counting one with DEBUG_QUERIES=1 outside production, else undefined (the client's own). */
export const queryFetch = (env: Env = process.env): typeof fetch | undefined =>
  env.DEBUG_QUERIES === "1" && env.NODE_ENV !== "production" ? counted : undefined;

// Test-only slow render (Task 99): the e2e check of the loading states (tests/e2e/loading.spec.ts) sends this header to hold a page's data
// for that many milliseconds (at most 5 s), so the loading state can be seen. A production build refuses it: the header does nothing there.
export const SLOW_HEADER = "x-test-slow-render";

export function slowMs(value: string | null | undefined, env: Env = process.env): number {
  if (env.NODE_ENV === "production" || !value) return 0;
  const ms = Number(value);
  return Number.isInteger(ms) && ms > 0 ? Math.min(ms, 5_000) : 0;
}

// Once per render (cache): every read of the render waits on the same delay.
export const slowForTest = cache(async (): Promise<void> => {
  if (process.env.NODE_ENV === "production") return;
  const ms = slowMs((await headers()).get(SLOW_HEADER));
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
});
