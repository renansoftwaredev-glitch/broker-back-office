import { AppLink } from "@/components/app-link";
import { CalendarList } from "@/components/calendars/calendar-list";
import { CalendarPreferences } from "@/components/calendars/preferences";
import { Schedules } from "@/components/calendars/schedules";
import { Services } from "@/components/calendars/services";
import { CalendarTabs, Panel, type Tab, TABS } from "@/components/calendars/shared";
import { CALENDAR_WORDS } from "@/lib/calendars/words";
import { getCalendarSettings } from "@/lib/data/calendars";
import { getClient, getClientPowers, param, parseId } from "@/lib/data/load";

export const metadata = { title: "Calendars" };

// Settings → Business → Calendars (Task R5a-2; spec R5a; Rulings EN368, EN372; the approved mockup design/mocks/r5/settings-calendars.html):
// the Calendars, Services, Availability and Preferences tabs, each its own address (?tab=). Owners and admins manage them; the database
// refuses anyone else (the calendar functions and clients' update policy). Staff are pointed to My availability, their own hours.
export default async function CalendarsPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/calendars">) {
  const clientId = parseId((await params).clientId);
  const asked = param((await searchParams).tab);
  const tab: Tab = TABS.find((t) => t.key === asked)?.key ?? "calendars";
  const [client, powers] = await Promise.all([getClient(clientId), getClientPowers(clientId)]);
  const head = (
    <div className="min-w-0">
      <h2 id="calendars-title" className="font-heading text-[1.375rem] leading-[1.875rem] font-semibold tracking-[-0.008em]">
        Calendars
      </h2>
      <p className="mt-1 max-w-[62ch] text-[0.9375rem] leading-6 text-muted-foreground">
        {`The ways customers book time with ${client.name}. Each calendar has its own booking link to share or put on the website.`}
      </p>
    </div>
  );
  if (!powers.admin)
    return (
      <section aria-labelledby="calendars-title" className="flex min-w-0 flex-col gap-4">
        {head}
        <p className="card p-5 text-sm">
          {`${CALENDAR_WORDS.staffOnly} Your own hours: `}
          <AppLink href={`/clients/${clientId}/settings/my-availability`}>My availability</AppLink>
        </p>
      </section>
    );

  const settings = await getCalendarSettings(clientId);
  const tabs = <CalendarTabs base={`/clients/${clientId}/settings/calendars`} current={tab} counts={{ calendars: settings.calendars.length, services: settings.services.length }} />;
  return (
    <section aria-labelledby="calendars-title" className="flex min-w-0 flex-col gap-5">
      {tab === "calendars" ? (
        <CalendarList
          calendars={settings.calendars}
          data={{
            clientId, services: settings.services, schedules: settings.schedules, team: settings.team, businessHours: settings.businessHours,
            defaultZone: settings.defaultZone, defaultInterval: settings.preferences.slotIntervalMin,
          }}
          timeZone={client.timezone}
          now={new Date().toISOString()}
          head={head}
          tabs={tabs}
        />
      ) : (
        <>
          {head}
          {tabs}
          <Panel tab={tab}>
            {tab === "services" && <Services clientId={clientId} services={settings.services} calendars={settings.calendars} />}
            {tab === "availability" && (
              <Schedules
                clientId={clientId}
                schedules={settings.schedules}
                calendars={settings.calendars}
                team={settings.team}
                businessHours={settings.businessHours}
                defaultZone={settings.defaultZone}
                timeZones={settings.timeZones}
                me={null}
              />
            )}
            {tab === "preferences" && <CalendarPreferences clientId={clientId} businessZone={client.timezone} preferences={settings.preferences} timeZones={settings.timeZones} />}
          </Panel>
        </>
      )}
    </section>
  );
}
