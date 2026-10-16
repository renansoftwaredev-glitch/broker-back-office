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
