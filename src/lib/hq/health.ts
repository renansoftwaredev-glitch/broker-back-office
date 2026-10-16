import "server-only";
import { rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

// Agency HQ's Health and Errors (engine Task 89): through the member's own session; row-level security lets agency owners (with MFA) read
// both and everyone else nothing.
// `key`: its kind before the colon; "payment_unrecorded" and "webhook_repeat" stay until an owner or admin marks them done (Task 92)
export type HealthProblemRow = { id: number; key: string; words: string; todo: string; opened_at: string; seen_at: string };
export type AppErrorRow = { id: number; source: string; route: string; name: string; code: string | null; count: number; last_at: string };

export async function loadHealth(): Promise<{ problems: HealthProblemRow[]; errors: AppErrorRow[] }> {
  const supabase = await createServerSupabase();
  const [problems, errors] = await Promise.all([
    supabase.from("health_problems").select("id, key, words, todo, opened_at, seen_at").is("resolved_at", null).order("opened_at"),
    supabase.from("app_errors").select("id, source, route, name, code, count, last_at").order("last_at", { ascending: false }).limit(20),
  ]);
  return { problems: rows(problems, "load the health problems"), errors: rows(errors, "load the errors") };
}
