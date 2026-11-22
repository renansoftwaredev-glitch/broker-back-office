import { AiRepliesSettings, type Unavailable } from "@/components/ai-replies-settings";
import { aiOff } from "@/lib/automation/content";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { getClient, getClientPowers, one, parseId, row, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "AI replies" };

// Task R4c-2 (EN339, EN354): the client's "Auto-pilot for texts" (unlocked at 20 suggested replies sent, shown with the count) and "Suggest a
// reply when a text comes in". Every member reads them under their own session; owners and admins turn them on or off. Never for a funding
// or credit-repair client, a healthcare pack, a plan without AI or a demo agency (the switches say why). Ruling EN970 (F2-P): a funding client of
// Trifecta's own agency has them.
export default async function AiRepliesPage({ params }: PageProps<"/clients/[clientId]/settings/ai-replies">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const client = await getClient(clientId);
  const [powers, switches, sent, status, demo, pack, hours] = await Promise.all([
    getClientPowers(clientId),
    supabase.from("client_ai_replies").select("auto_pilot, auto_suggest").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("ai_replies_unlock", { p_client_id: clientId }),
    supabase.rpc("ai_status", { p_client_id: clientId }),
    supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", clientId).single(),
    client.pack_key ? supabase.from("packs").select("definition").eq("key", client.pack_key).eq("version", client.pack_version ?? 0).maybeSingle() : null,
    supabase.from("client_business_hours").select("id").eq("client_id", clientId).limit(1),
  ]);
  const on = row(switches, "load AI replies");
  const flags = (pack ? (row(pack, "load the pack") as { definition: { compliance_flags?: unknown } } | null)?.definition?.compliance_flags : null) ?? [];
  const off = aiOff(client.pack_key, client.pack_key === "funding" && (await getOwnAgencyClient(clientId)));
  const unavailable: Unavailable | null = off
    ? "status_only"
    : Array.isArray(flags) && flags.includes("hipaa")
      ? "healthcare"
      : one(row(demo, "load the agency")?.agencies)?.is_demo === true
        ? "demo"
        : (row(status, "load the AI add-on") as { addon?: boolean } | null)?.addon !== true
          ? "no_ai"
          : null;
  return (
    <AiRepliesSettings
      clientId={clientId}
      admin={powers.admin}
      unavailable={unavailable}
      autoPilot={on?.auto_pilot === true}
      autoSuggest={on?.auto_suggest === true}
      sent={row(sent, "load the suggested replies sent") ?? 0}
      hoursSet={rows(hours, "load the business hours").length > 0}
    />
  );
}
