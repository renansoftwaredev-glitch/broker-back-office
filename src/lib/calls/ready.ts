import "server-only";
import type { Supabase } from "@/lib/actions/common";
import { twilioOff } from "@/lib/automation/content";
import { takesBrowserCalls } from "@/lib/calls/words";

/** Whether the person can press Call on this client (Task R4b-1): a demo agency always can (its calls are recorded, never made, EN283);
 *  otherwise the client needs a connected texting and calling account with a number (its own Twilio account, PR1). `ways`: how the person
 *  can call (R4b-2): in this browser (Browser or Both), and by their phone (My phone or Both, with a cell). `missing` says what is not
 *  there yet: the number, or (no way at all) the cell; "pack" for credit repair (R4b-4 fix round 1, m4; Ruling EN962: funding calls). */
export type CallReady = { demo: boolean; missing: "number" | "cell" | "pack" | null; ways: ("browser" | "phone")[]; abroad: boolean };

/** The member's own reads under row-level security: the client's account and numbers, and their own call settings. `abroad`: the client's
 *  "Allow calls to other countries" (Task C174, C169), which the top bar's dialer follows. */
export async function callReadiness(supabase: Supabase, clientId: number): Promise<CallReady> {
  const [setup, mine] = await Promise.all([
    supabase
      .from("clients")
      .select("pack_key, agencies!clients_agency_id_fkey(is_demo), connections(provider, status), phone_numbers(provider), messaging_settings(calls_abroad)")
      .eq("id", clientId)
      .maybeSingle(),
    supabase.from("user_call_settings").select("mode, cell_e164").maybeSingle(),
  ]);
  if (setup.error) throw new Error(`could not read the calling setup (${setup.error.code})`);
  if (mine.error) throw new Error(`could not read your call settings (${mine.error.code})`);
  const agency = setup.data?.agencies as { is_demo: boolean } | { is_demo: boolean }[] | null | undefined;
  const demo = (Array.isArray(agency) ? agency[0] : agency)?.is_demo === true;
  const settings = setup.data?.messaging_settings as { calls_abroad: boolean } | { calls_abroad: boolean }[] | null | undefined;
  const abroad = (Array.isArray(settings) ? settings[0] : settings)?.calls_abroad === true;
  if (demo) return { demo, missing: null, ways: ["phone"], abroad }; // a demo call is recorded, never made: no browser, no cell (EN283)
  // Task R4b-4 fix round 1, m4: credit repair texts through GoHighLevel only, so calls are not set up there (no link to a page it does not
  // have); Ruling EN962: a funding account calls through its own Twilio as every other pack. A demo agency's stay as they were above (EN283)
  if (twilioOff(setup.data?.pack_key ?? null)) return { demo, missing: "pack", ways: [], abroad };
  const connected = (setup.data?.connections ?? []).some((c) => c.provider === "twilio" && c.status === "connected");
  const numbered = (setup.data?.phone_numbers ?? []).some((n) => n.provider === "twilio");
  const mode = mine.data?.mode ?? "phone";
  const cell = mode === "phone" || mode === "both" ? (mine.data?.cell_e164 ?? null) : null;
  const ways: CallReady["ways"] = [...(takesBrowserCalls(mode) ? (["browser"] as const) : []), ...(cell ? (["phone"] as const) : [])];
  if (!connected || !numbered) return { demo, missing: "number", ways, abroad };
  return { demo, missing: ways.length > 0 ? null : "cell", ways, abroad };
}
