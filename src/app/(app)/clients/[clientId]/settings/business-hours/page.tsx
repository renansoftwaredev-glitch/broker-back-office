import { Clock } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { BusinessHoursForm } from "@/components/business-hours-form";
import { hoursState, hoursWords } from "@/lib/conversations/hours";
import { getClient, getClientPowers, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Business hours" };

// Task R4c-2 (EN339): when the business answers, each weekday, in its own time zone; closed days count as closed. Every member who reaches
// the client reads them; owners and admins change them. Auto-pilot replies only inside them, and suggested replies never promise a time
// outside them.
export default async function BusinessHoursPage({ params }: PageProps<"/clients/[clientId]/settings/business-hours">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, powers, hours, closed] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", clientId).order("weekday").order("opens"),
    supabase.from("client_closed_days").select("starts_on, ends_on, repeats_yearly").eq("client_id", clientId),
  ]);
  const week = rows(hours, "load the business hours");
  const now = new Date();
  const words = hoursWords(hoursState({ hours: week, closed: rows(closed, "load the closed days"), timeZone: client.timezone, now }), client.timezone, now);
  return (
    <section aria-labelledby="hours-title" className="card flex min-w-0 flex-col gap-4 p-5">
      <h2 id="hours-title" className="section-title">Business hours</h2>
      <p className="meta max-w-prose">
        When the business answers, in its own time zone ({client.timezone}). Closed days count as closed. Auto-pilot replies only inside these hours, and suggested
        replies never promise a time outside them.
      </p>
      <p className="flex items-center gap-2 text-sm">
        <Clock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span>
          <span className="font-medium">{words.charAt(0).toUpperCase() + words.slice(1)}</span>
        </span>
      </p>
      <BusinessHoursForm clientId={clientId} hours={week} admin={powers.admin} />
      <p className="meta">
        Holidays and time off: <AppLink href={`/clients/${clientId}/settings/closed-days`}>Closed days</AppLink>
      </p>
    </section>
  );
}
