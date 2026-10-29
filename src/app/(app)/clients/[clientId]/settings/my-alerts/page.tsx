import { MyAlertsForm } from "@/components/my-alerts";
import { type AlertKind, MY_ALERTS_WORDS } from "@/lib/calendars/alerts";
import { getClient, parseId } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "My appointment alerts" };

// Settings → My appointment alerts (Task R5c-4, C201): each person's own choice of which booking changes reach them by email and by text
// (user_alert_settings, the same row on every client, as My calls), whether they hear of their calendars' bookings that are someone
// else's, and the cell a texted code checked. my_alerts reads it with the person's own session (membership, aal2) and says why this
// business cannot text the team, when it cannot.
export default async function MyAlertsPage({ params }: PageProps<"/clients/[clientId]/settings/my-alerts">) {
  const clientId = parseId((await params).clientId);
  await getClient(clientId); // a client the member does not reach is not found, as on every Settings page
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("my_alerts", { p_client_id: clientId });
  if (error) throw new Error(`could not load your alerts (${error.code})`);
  const view = data as { email: AlertKind[]; sms: AlertKind[]; others: boolean; cell: string | null; verified: boolean; opted_out: boolean; texts_off: string | null };
  return (
    <section aria-labelledby="my-alerts" className="flex min-w-0 flex-col gap-4">
      <div>
        <h2 id="my-alerts" className="font-heading text-lg font-semibold">
          {MY_ALERTS_WORDS.title}
        </h2>
        <p className="meta">{MY_ALERTS_WORDS.intro}</p>
      </div>
      <MyAlertsForm clientId={clientId} {...view} />
    </section>
  );
}
