import Link from "next/link";
import { type DncList, DncLists } from "@/components/dnc-lists";
import { AddNumber, CallsAbroadSwitch, type PhoneNumberRow, PhoneNumberItem } from "@/components/phone-numbers";
import { isStatusOnly } from "@/lib/automation/content";
import { getAgencyRole, getClient, getClientPowers, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Phone numbers" };

// Settings > Phone numbers (Task R4b-4, Ruling EN345): the client's Twilio numbers, one row each, the default first. Every member reads
// them (row-level security); owners and admins name them, choose the default, change their call settings (moved here from the
// Connections page) and add a number while Twilio is connected. Nothing here calls Twilio on load. Funding and credit-repair clients text
// through GoHighLevel only, so they have no numbers here (the menu leaves the page out). Task C174 (C169): "Allow calls to other
// countries" (every member reads it, only an owner changes it), and under each number the forward numbers a call does not ring, and why.
// Task R6a-6: in Trifecta's own account, the national do-not-call lists sales calls check (every member reads them, an owner uploads one).
export default async function PhoneNumbersPage({ params }: PageProps<"/clients/[clientId]/settings/phone-numbers">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, powers, numbers, twilio, settings] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase
      .from("phone_numbers")
      .select("id, e164, label, number_type, is_default, voice_on, forward_to, ring_seconds, voicemail_greeting, record_calls, record_notice, transcribe_calls")
      .eq("client_id", clientId)
      .order("is_default", { ascending: false })
      .order("created_at")
      .order("id"),
    supabase.from("connections").select("status").eq("client_id", clientId).eq("provider", "twilio").maybeSingle(),
    supabase.from("messaging_settings").select("calls_abroad").eq("client_id", clientId).maybeSingle(),
  ]);
  const list: PhoneNumberRow[] = rows(numbers, "load the numbers");
  if (twilio.error) throw new Error(`could not load the Twilio connection (${twilio.error.code})`);
  const connected = twilio.data?.status === "connected";
  if (settings.error) throw new Error(`could not load the call settings (${settings.error.code})`);
  const abroad = settings.data?.calls_abroad === true;
  const owner = (await getAgencyRole(client.agency_id)) === "owner";
  const admin = powers.admin;
  // Task R4b-3 re-review R-5: a healthcare (hipaa) pack, so the transcript switch says when to turn it on (as the Connections page)
  const flags = client.pack_key
    ? (await supabase.from("packs").select("flags:definition->compliance_flags").eq("key", client.pack_key).eq("version", client.pack_version ?? 0).maybeSingle()).data
    : null;
  const hipaa = Array.isArray(flags?.flags) && flags.flags.includes("hipaa");
  // null for every account but Trifecta's own (dnc_list_status); only an ai-agency account can be that one
  const dnc = client.pack_key === "ai-agency" ? await supabase.rpc("dnc_list_status", { p_client_id: clientId }) : null;
  if (dnc?.error) throw new Error(`could not load the do-not-call lists (${dnc.error.code})`);
  const dncLists = (dnc?.data ?? null) as DncList[] | null;
  const connections = `/clients/${clientId}/settings/connections`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="phone-numbers-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="phone-numbers-title" className="section-title">
            Phone numbers
          </h2>
          <p className="meta max-w-prose">
            The numbers this business texts and calls from, in its own Twilio account. The default is used when nothing else picks a number: a
            conversation that never texted, and a call to someone who never texted. Workflow texts let Twilio pick among them.
          </p>
        </div>
        {isStatusOnly(client.pack_key) ? (
          <p className="border-t px-5 py-4 text-sm max-md:px-4">This client texts through GoHighLevel, so it has no phone numbers here.</p>
        ) : list.length === 0 ? (
          <p className="border-t px-5 py-4 text-sm max-md:px-4">
            No numbers yet.{" "}
            {!connected ? (
              admin ? (
                <>
                  Connect Twilio first in{" "}
                  <Link href={connections} className="underline underline-offset-4 hover:no-underline">
                    Settings, Connections
                  </Link>
                  .
                </>
              ) : (
                "Ask an owner to connect a phone number."
              )
            ) : admin ? (
              "Add one below, or use a number already in the Twilio account from Settings, Connections."
            ) : (
              "Ask an owner to connect a phone number."
            )}
          </p>
        ) : (
          <ul aria-label="Phone numbers" className="flex flex-col">
            {list.map((n) => (
              <PhoneNumberItem key={n.id} clientId={clientId} number={n} admin={admin} editable={admin && connected} business={client.name} hipaa={hipaa} abroad={abroad} />
            ))}
          </ul>
        )}
      </section>
      {connected && !isStatusOnly(client.pack_key) && <CallsAbroadSwitch clientId={clientId} on={abroad} owner={owner} />}
      {admin && connected && !isStatusOnly(client.pack_key) && <AddNumber clientId={clientId} />}
      {dncLists && <DncLists clientId={clientId} lists={dncLists} owner={owner} />}
    </div>
  );
}
