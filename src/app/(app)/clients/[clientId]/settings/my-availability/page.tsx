import { GoogleBusyNotice, PersonBusyWords } from "@/components/calendars/google-busy";
import { Schedules } from "@/components/calendars/schedules";
import { getCalendarSettings } from "@/lib/data/calendars";
import { getClaims, getClient, getClientPowers, getUserId, parseId } from "@/lib/data/load";

export const metadata = { title: "My availability" };

// Settings → My availability (Task R5a-2): each person's own schedules on this client (the hours calendars may offer of them) with their
// special dates. Every member has it; the schedule functions let a person change only their own (owners and admins change everyone's on
// Calendars → Availability). Task R5b-1: whether busy times in their Google Calendar stay out of their booking times, and the client's
// Google busy times line or banner (its buttons for owners and admins only).
export default async function MyAvailabilityPage({ params }: PageProps<"/clients/[clientId]/settings/my-availability">) {
  const clientId = parseId((await params).clientId);
  const [, userId, claims, powers] = await Promise.all([getClient(clientId), getUserId(), getClaims(), getClientPowers(clientId)]); // a client the member does not reach is not found
  const settings = await getCalendarSettings(clientId);
  const email = settings.team.find((m) => m.userId === userId)?.email ?? String(claims?.claims.email ?? "");
  return (
    <section aria-labelledby="my-availability" className="flex min-w-0 flex-col gap-4">
      <h2 id="my-availability" className="font-heading text-lg font-semibold">
        My availability
      </h2>
      <PersonBusyWords busy={settings.busy} userId={userId} className="-mt-2" />
      <GoogleBusyNotice clientId={clientId} busy={settings.busy} admin={powers.admin} />
      <Schedules
        clientId={clientId}
        schedules={settings.schedules.filter((s) => s.owner_user_id === userId)}
        calendars={settings.calendars}
        team={settings.team}
        businessHours={settings.businessHours}
        defaultZone={settings.defaultZone}
        timeZones={settings.timeZones}
        me={{ userId, email }}
      />
    </section>
  );
}
