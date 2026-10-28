import { VoiceForm } from "@/components/prospecting/voice-form";
import { getClientPowers } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

// Task R6b-1 (EN428 C23): the slot for the writing voice in Settings → Sending. Lane 1 owns that page (R6c-2) and renders this component;
// lane 2 owns the component. Task R6b-4 (spec "Voice"): 3 to 5 sample emails [A], "do" and "don't" lines, Reset; one voice for the account
// [A]; tone only (the writer takes its tone, never a fact; the Fact check never sees it). Owners and admins change it (outreach_voice_save);
// everyone on the account reads it.
export async function VoiceSection({ clientId }: { clientId: number }) {
  const supabase = await createServerSupabase();
  const [settings, powers] = await Promise.all([
    supabase.from("messaging_settings").select("outreach_voice").eq("client_id", clientId).maybeSingle(),
    getClientPowers(clientId),
  ]);
  if (settings.error) throw new Error(`could not load the writing voice (${settings.error.code})`);
  const voice = ((settings.data as { outreach_voice: { samples: string[]; do: string[]; dont: string[] } | null } | null)?.outreach_voice) ?? null;
  return (
    <section aria-labelledby="voice-title" className="card flex min-w-0 flex-col">
      <div className="px-5 pt-4 pb-3 max-md:px-4">
        <h2 id="voice-title" className="section-title">Writing voice</h2>
        <p className="meta max-w-prose">
          How prospecting emails sound: 3 to 5 sample emails and a few do and don&apos;t lines. The writer takes only the tone from them, never a
          fact; every fact still comes from the lead&apos;s own facts and passes both checks.
        </p>
      </div>
      <VoiceForm clientId={clientId} voice={voice} admin={powers.admin} />
    </section>
  );
}
