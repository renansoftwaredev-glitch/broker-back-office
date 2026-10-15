import { ScoringRules } from "@/components/scoring-rules-form";
import { getClientPowers, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Scoring" };

// Lead scoring (engine Task 71): the rules that add up into each contact's score. Every member who reaches the client reads them; owners
// and admins change them (EN16).
export default async function ScoringPage({ params }: PageProps<"/clients/[clientId]/settings/scoring">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [powers, rules] = await Promise.all([
    getClientPowers(clientId),
    supabase.from("scoring_rules").select("event_kind, points, enabled").eq("client_id", clientId).order("id"),
  ]);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <ScoringRules clientId={clientId} rules={rows(rules, "load the scoring rules")} admin={powers.admin} />
      <p className="meta max-w-prose">Use the score as a filter on a workflow&apos;s trigger or in an if/else, or start a workflow when it changes with the trigger &quot;A score changes&quot;.</p>
    </div>
  );
}
