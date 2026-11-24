// AIO-1 fix round 2 (correctness F2): why a client's AI replies (Auto-pilot for texts and "Suggest a reply when a text comes in") cannot turn
// on, and the suggested replies sent toward Auto-pilot's unlock: Settings, AI replies' own values (Task R4c-2, EN339, EN354), which Settings,
// AI shows beside the same two switches. Read with the member's own session. Never for a funding or credit-repair client, a healthcare pack, a
// plan without AI or a demo agency; Ruling EN970 (F2-P): a funding client of Trifecta's own agency has them.
import "server-only";
import type { Unavailable } from "@/components/ai-replies-settings";
import { aiOff } from "@/lib/automation/content";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { one, row } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export async function getAiRepliesState(client: { id: number; pack_key: string | null; pack_version: number | null }): Promise<{ unavailable: Unavailable | null; sent: number }> {
  const supabase = await createServerSupabase();
  const [sent, status, demo, pack] = await Promise.all([
    supabase.rpc("ai_replies_unlock", { p_client_id: client.id }),
    supabase.rpc("ai_status", { p_client_id: client.id }),
    supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", client.id).single(),
    client.pack_key ? supabase.from("packs").select("definition").eq("key", client.pack_key).eq("version", client.pack_version ?? 0).maybeSingle() : null,
  ]);
  const flags = (pack ? (row(pack, "load the pack") as { definition: { compliance_flags?: unknown } } | null)?.definition?.compliance_flags : null) ?? [];
  const off = aiOff(client.pack_key, client.pack_key === "funding" && (await getOwnAgencyClient(client.id)));
  const unavailable: Unavailable | null = off
    ? "status_only"
    : Array.isArray(flags) && flags.includes("hipaa")
      ? "healthcare"
      : one(row(demo, "load the agency")?.agencies)?.is_demo === true
        ? "demo"
        : (row(status, "load the AI add-on") as { addon?: boolean } | null)?.addon !== true
          ? "no_ai"
          : null;
  return { unavailable, sent: row(sent, "load the suggested replies sent") ?? 0 };
}
