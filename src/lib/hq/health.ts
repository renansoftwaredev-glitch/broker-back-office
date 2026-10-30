import "server-only";
import { rows } from "@/lib/data/load";
import { NOT_THE_APP } from "@/lib/monitoring/scrub";
import { createServerSupabase } from "@/lib/supabase/server";

// Agency HQ's Health and Errors (engine Task 89): through the member's own session; row-level security lets agency owners (with MFA) read
// both and everyone else nothing. Task R6f-3 (P1): Health words name clients, so Health is the platform's own agency's: only its owners read
// the problems (public.is_platform_owner), and for anyone else this is null, so HQ shows no System health at all.
// `key`: its kind before the colon; "payment_unrecorded" and "webhook_repeat" stay until an owner or admin marks them done (Task 92)
export type HealthProblemRow = { id: number; key: string; words: string; todo: string; opened_at: string; seen_at: string };
export type AppErrorRow = { id: number; source: string; route: string; name: string; code: string | null; count: number; last_at: string };

// Task C174 (C173): a browser error from code the app does not run (an extension's, or a script injected into the page: NOT_THE_APP) is
// kept but is not an app error: left out of the list and its count, and only counted apart (`notApp`, its kinds).
export async function loadHealth(): Promise<{ problems: HealthProblemRow[]; errors: AppErrorRow[]; notApp: number } | null> {
  const supabase = await createServerSupabase();
  const [mine, problems, errors, notApp] = await Promise.all([
    supabase.rpc("is_platform_owner"),
    supabase.from("health_problems").select("id, key, words, todo, opened_at, seen_at").is("resolved_at", null).order("opened_at"),
    supabase
      .from("app_errors")
      .select("id, source, route, name, code, count, last_at")
      .or(`code.is.null,code.not.in.(${NOT_THE_APP.join(",")})`)
      .order("last_at", { ascending: false })
      .limit(20),
    supabase.from("app_errors").select("id", { count: "exact", head: true }).in("code", [...NOT_THE_APP]),
  ]);
  if (mine.error) throw new Error(`could not read whether this is the platform's owner (${mine.error.code})`);
  if (mine.data !== true) return null;
  if (notApp.error) throw new Error(`could not count the errors (${notApp.error.code})`);
  return { problems: rows(problems, "load the health problems"), errors: rows(errors, "load the errors"), notApp: notApp.count ?? 0 };
}
