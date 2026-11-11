import { isAppRoute } from "@/lib/monitoring/app-routes";
import { recordAppError } from "@/lib/monitoring/record";
import { browserReport } from "@/lib/monitoring/scrub";
import { readCapped } from "@/lib/read-capped";
import { createServerSupabase } from "@/lib/supabase/server";

// A browser's error report (engine Task 89, EN178), sent by reportBrowserError. Outside the proxy's session check (src/proxy.ts), so an
// error on a public link page (/p/, /d/, /s/) is captured too. Anyone can post here, so: the same origin only (a page on another site
// cannot post from a visitor's browser; a script can set any Origin, so this is a CSRF defence only), 8 KB at most, only the fields
// browserReport keeps (scrubbed again), and app_error_record keeps one row per error with a count, at most 60 new rows a minute and 1,000 in
// all. QF-3 SL7 (= SI3): before the database, at most PER_MINUTE reports a minute per caller (the signed-in session when there is one,
// else the client's address), and only reports whose route is one of the app's pages. Answers 204 whatever it kept, so it tells a
// sender nothing.
export const maxDuration = 10;

const MAX_BODY = 8_192;
const PER_MINUTE = 10; // [A] a page that keeps failing sends a few; past this, the same error again tells HQ nothing new
const answer = (status = 204) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

// shortcut: counted in this instance's memory, so a sender spread over many instances gets a budget in each; the database's own caps
// (60 new rows a minute, 1,000 in all) and Renan's Firewall rule (settings 6) still hold. A shared store if that ever matters.
const counts = new Map<string, { minute: number; n: number }>();
function allowed(key: string): boolean {
  const minute = Math.floor(Date.now() / 60_000);
  if (counts.size > 10_000) for (const [k, v] of counts) if (v.minute !== minute) counts.delete(k); // old minutes go; memory stays small
  const seen = counts.get(key);
  if (!seen || seen.minute !== minute) {
    counts.set(key, { minute, n: 1 });
    return true;
  }
  seen.n++;
  return seen.n <= PER_MINUTE;
}

// The caller: their session when the cookie holds a valid one (getClaims checks the token's signature), else the first x-forwarded-for
// entry, which the host sets.
async function callerKey(request: Request): Promise<string> {
  try {
    const { data } = await (await createServerSupabase()).auth.getClaims();
    const session = data?.claims.session_id;
    if (typeof session === "string" && session) return `s:${session}`;
  } catch {
    // no session to read: the address decides
  }
  return `a:${request.headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 100) || "unknown"}`;
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== new URL(request.url).host) return answer(403);
  const raw = await readCapped(request, MAX_BODY);
  if (raw === null) return answer(413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return answer();
  }
  const report = browserReport(body);
  if (report && isAppRoute(report.route) && allowed(await callerKey(request))) await recordAppError(report);
  return answer();
}
