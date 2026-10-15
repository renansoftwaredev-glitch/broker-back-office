import "server-only";
import { row, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import { addMonths, type MonthResults, parseResults } from "./month";

export type EmailStatus = { sender: boolean; demo: boolean; owner: boolean; emailed: boolean; lastSentAt: string | null };

// The Results page's reads (engine Task 91), through the member's own session: the month and the one before it (results_month leaves the
// money lines null for a member without the money power, EN10), and the email card's facts.
export async function loadResults(clientId: number, month: string): Promise<{ now: MonthResults; before: MonthResults; email: EmailStatus }> {
  const supabase = await createServerSupabase();
  const [now, before, status] = await Promise.all([
    supabase.rpc("results_month", { p_client_id: clientId, p_month: `${month}-01` }),
    supabase.rpc("results_month", { p_client_id: clientId, p_month: `${addMonths(month, -1)}-01` }),
    supabase.rpc("results_email_status", { p_client_id: clientId }),
  ]);
  const s = rows(status, "load the monthly email")[0];
  return {
    now: parseResults(row(now, "load the results")),
    before: parseResults(row(before, "load the month before")),
    email: { sender: s?.sender ?? false, demo: s?.demo ?? false, owner: s?.owner ?? false, emailed: s?.emailed ?? false, lastSentAt: s?.last_sent_at ?? null },
  };
}
