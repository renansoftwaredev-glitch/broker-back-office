import { notFound } from "next/navigation";
import { TryIt } from "@/components/demo/try-it";
import { PageHeader } from "@/components/page-header";
import { appUrl } from "@/lib/app-url";
import { parseId } from "@/lib/data/load";
import { DEMO_WORDS, textBack } from "@/lib/demo/context";
import { loadProspect } from "@/lib/demo/prospect";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Try it" };

// Task DS-3 (demo spec §2 D-b, D-c, D-g; §5 Flow B): Try it, the typed demo chat on one prospect. The prospect is read with the member's own
// session (owners of its agency only, MFA; anyone else gets a 404, as for other owner pages). The missed-call text is built here from the
// pack's own words and the demo client's booking page (the receptionist's calendar), read the same way; the chat itself runs in TryIt.
export default async function TryItPage({ params }: { params: Promise<{ prospectId: string }> }) {
  const id = parseId((await params).prospectId);
  const supabase = await createServerSupabase();
  const prospect = await loadProspect(supabase, id);
  if (!prospect) notFound();
  const [client, settings] = await Promise.all([
    supabase.from("clients").select("booking_slug").eq("id", prospect.client_id).maybeSingle(),
    supabase.from("receptionist_settings").select("allowed_calendars").eq("client_id", prospect.client_id).maybeSingle(),
  ]);
  const calendarId = settings.data?.allowed_calendars?.[0] ?? null;
  const calendar = calendarId === null ? null : (await supabase.from("calendars").select("slug").eq("client_id", prospect.client_id).eq("id", calendarId).eq("active", true).maybeSingle()).data;
  // shortcut: a failed read of the slug or calendar leaves the booking line out; the rest of the text still shows
  const bookingUrl = client.data?.booking_slug && calendar?.slug ? appUrl(`/b/${client.data.booking_slug}/${calendar.slug}`) : null;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={`${DEMO_WORDS.title}: ${prospect.business_name}`} intro={DEMO_WORDS.intro(prospect.business_name)} />
      <TryIt prospectId={prospect.id} business={prospect.business_name} textBack={textBack(prospect.business_name, bookingUrl)} />
    </div>
  );
}
