import { MyCallsForm } from "@/components/calls";
import { type CallMode, MY_CALLS_WORDS } from "@/lib/calls/words";
import { formatPhone } from "@/lib/contacts/phone";
import { getClient, parseId } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "My calls" };

// Settings, My calls (Task R4b-1): each person's own call settings, not the client's (user_call_settings; row-level security keeps each to
// its own person). Every member has it, on every client's Settings: the same row. Task R4b-2: Browser, My phone and
// Both are offered (EN309 lifted).
export default async function MyCallsPage({ params }: PageProps<"/clients/[clientId]/settings/my-calls">) {
  await getClient(parseId((await params).clientId)); // a client the member does not reach is not found, as on every Settings page
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.from("user_call_settings").select("mode, cell_e164").maybeSingle();
  if (error) throw new Error(`could not load your call settings (${error.code})`);
  return (
    <section aria-labelledby="my-calls" className="flex flex-col gap-4">
      <div>
        <h2 id="my-calls" className="font-heading text-lg font-semibold">
          My calls
        </h2>
        <p className="meta">{MY_CALLS_WORDS.intro}</p>
      </div>
      <MyCallsForm cell={formatPhone(data?.cell_e164 ?? null)} mode={(data?.mode ?? "phone") as CallMode} />
    </section>
  );
}
