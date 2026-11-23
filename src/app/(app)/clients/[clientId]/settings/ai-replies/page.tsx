import { AiRepliesSettings } from "@/components/ai-replies-settings";
import { getAiRepliesState } from "@/lib/data/ai-replies";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "AI replies" };

// Task R4c-2 (EN339, EN354): the client's "Auto-pilot for texts" (unlocked at 20 suggested replies sent, shown with the count) and "Suggest a
// reply when a text comes in". Every member reads them under their own session; owners and admins turn them on or off. Never for a funding
// or credit-repair client, a healthcare pack, a plan without AI or a demo agency (the switches say why). Ruling EN970 (F2-P): a funding client of
// Trifecta's own agency has them. AIO-1 fix round 2 (F2): why they cannot turn on, and the unlock count, are getAiRepliesState's, which
// Settings, AI shows too.
export default async function AiRepliesPage({ params }: PageProps<"/clients/[clientId]/settings/ai-replies">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const client = await getClient(clientId);
  const [powers, switches, { unavailable, sent }, hours] = await Promise.all([
    getClientPowers(clientId),
    supabase.from("client_ai_replies").select("auto_pilot, auto_suggest").eq("client_id", clientId).maybeSingle(),
    getAiRepliesState(client),
    supabase.from("client_business_hours").select("id").eq("client_id", clientId).limit(1),
  ]);
  const on = row(switches, "load AI replies");
  return (
    <AiRepliesSettings
      clientId={clientId}
      admin={powers.admin}
      unavailable={unavailable}
      autoPilot={on?.auto_pilot === true}
      autoSuggest={on?.auto_suggest === true}
      sent={sent}
      hoursSet={rows(hours, "load the business hours").length > 0}
    />
  );
}
