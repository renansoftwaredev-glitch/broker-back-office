import { MyCalendar } from "@/components/my-calendar";
import { MY_CALENDAR_WORDS, myGoogleNotice, myGoogleOf, writeOf } from "@/lib/calendars/busy";
import { getClient, parseId } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "My calendar" };

// Settings → My calendar (Task R5c-3): the signed-in person's own Google Calendar on this client (person_google: row-level security keeps
// each to their own row, after MFA), and, until they connect one, where their bookings go (the client's own Google, which every member reads
// on Connections). Every member has it, as My calls and My appointment alerts. ?connected=google or ?error=<kind>: the callback's outcome.
export default async function MyCalendarPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/my-calendar">) {
  const clientId = parseId((await params).clientId);
  await getClient(clientId); // a client the member does not reach is not found, as on every Settings page
  const query = await searchParams;
  const supabase = await createServerSupabase();
  const [mine, google] = await Promise.all([
    supabase.from("person_google").select("status, scopes, account_ref").eq("client_id", clientId).maybeSingle(),
    supabase.from("connections").select("status, scopes, account_ref").eq("client_id", clientId).eq("provider", "google").maybeSingle(),
  ]);
  if (mine.error) throw new Error(`could not load your Google Calendar (${mine.error.code})`);
  if (google.error) throw new Error(`could not load the business's Google connection (${google.error.code})`);
  return (
    <section aria-labelledby="my-calendar" className="flex min-w-0 flex-col gap-4">
      <div>
        <h2 id="my-calendar" className="font-heading text-lg font-semibold">
          {MY_CALENDAR_WORDS.title}
        </h2>
        <p className="meta">{MY_CALENDAR_WORDS.intro}</p>
      </div>
      <MyCalendar
        clientId={clientId}
        mine={myGoogleOf(mine.data)}
        client={writeOf(google.data)}
        account={google.data?.account_ref ?? null}
        notice={myGoogleNotice({ connected: query.connected, error: query.error })}
      />
    </section>
  );
}
