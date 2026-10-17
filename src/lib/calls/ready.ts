import "server-only";
import type { Supabase } from "@/lib/actions/common";

/** Whether the person can press Call on this client (Task R4b-1): a demo agency always can (its calls are recorded, never made, EN283);
 *  otherwise the client needs a connected texting and calling account with a number (its own Twilio account, PR1) and the person a cell
 *  (My calls). `missing` says what is not there yet. */
export type CallReady = { demo: boolean; missing: "number" | "cell" | null };

/** The member's own reads under row-level security: the client's account and numbers, and their own call settings. */
export async function callReadiness(supabase: Supabase, clientId: number): Promise<CallReady> {
  const [setup, mine] = await Promise.all([
    supabase
      .from("clients")
      .select("agencies!clients_agency_id_fkey(is_demo), connections(provider, status), phone_numbers(provider)")
      .eq("id", clientId)
      .maybeSingle(),
    supabase.from("user_call_settings").select("mode, cell_e164").maybeSingle(),
  ]);
  if (setup.error) throw new Error(`could not read the calling setup (${setup.error.code})`);
  if (mine.error) throw new Error(`could not read your call settings (${mine.error.code})`);
  const agency = setup.data?.agencies as { is_demo: boolean } | { is_demo: boolean }[] | null | undefined;
  const demo = (Array.isArray(agency) ? agency[0] : agency)?.is_demo === true;
  if (demo) return { demo, missing: null };
  const connected = (setup.data?.connections ?? []).some((c) => c.provider === "twilio" && c.status === "connected");
  const numbered = (setup.data?.phone_numbers ?? []).some((n) => n.provider === "twilio");
  if (!connected || !numbered) return { demo, missing: "number" };
  const cell = mine.data && (mine.data.mode === "phone" || mine.data.mode === "both") ? mine.data.cell_e164 : null;
  return { demo, missing: cell ? null : "cell" };
}
