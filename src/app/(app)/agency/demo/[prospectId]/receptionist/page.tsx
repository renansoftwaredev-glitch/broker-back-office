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
// pack's own words and the demo client's booking page, read the same way; the chat itself runs in TryIt. DS-7 (C536): the booking page is
// client_booking_path's, a page that opens by private.booking_page_open (the receptionist's service menu has none), else no link.
export default async function TryItPage({ params }: { params: Promise<{ prospectId: string }> }) {
  const id = parseId((await params).prospectId);
  const supabase = await createServerSupabase();
  const prospect = await loadProspect(supabase, id);
  if (!prospect) notFound();
  const path = await supabase.rpc("client_booking_path", { p_client_id: prospect.client_id });
  // shortcut: a failed read leaves the booking line out; the rest of the text still shows
  const bookingUrl = path.data ? appUrl(path.data) : null;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={`${DEMO_WORDS.title}: ${prospect.business_name}`} intro={DEMO_WORDS.intro(prospect.business_name)} />
      <TryIt prospectId={prospect.id} business={prospect.business_name} textBack={textBack(prospect.business_name, bookingUrl)} />
    </div>
  );
}
