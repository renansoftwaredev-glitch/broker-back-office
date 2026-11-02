import { AppLink } from "@/components/app-link";
import { CalendarList } from "@/components/calendars/calendar-list";
import { GoogleBusyNotice, GoogleWriteNotice } from "@/components/calendars/google-busy";
import { Groups } from "@/components/calendars/groups";
import { CalendarPreferences } from "@/components/calendars/preferences";
import { Schedules } from "@/components/calendars/schedules";
import { Services } from "@/components/calendars/services";
import { Statuses } from "@/components/calendars/statuses";
import { CalendarsHead, CalendarTabs, Panel } from "@/components/calendars/shared";
import { CALENDAR_WORDS, hasBookingPage, type Tab, TABS } from "@/lib/calendars/words";
import { getCalendarSettings, getDepositSettings } from "@/lib/data/calendars";
import { getClient, getClientPowers, param, parseId } from "@/lib/data/load";

export const metadata = { title: "Calendars" };

// Settings → Business → Calendars (Task R5a-2; spec R5a; Rulings EN368, EN372; the approved mockup design/mocks/r5/settings-calendars.html):
// the Calendars, Services, Availability and Preferences tabs, each its own address (?tab=). Owners and admins manage them; the database
// refuses anyone else (the calendar functions and clients' update policy). Staff are pointed to My availability, their own hours.
// Task R5c-1: the Groups tab (one link for several calendars), and round robin's "Who gets the next booking" (nextUp) in the wizard.
// Task R5d-4 (D23): the Statuses tab (the client's own appointment statuses and its names for the main ones).
export default async function CalendarsPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/calendars">) {
  const clientId = parseId((await params).clientId);
  const asked = param((await searchParams).tab);
  const tab: Tab = TABS.find((t) => t.key === asked)?.key ?? "calendars";
  const [client, powers] = await Promise.all([getClient(clientId), getClientPowers(clientId)]);
  const intro = `The ways customers book time with ${client.name}. Each calendar has its own booking link to share or put on the website.`;
  if (!powers.admin)
    return (
      <section aria-labelledby="calendars-title" className="flex min-w-0 flex-col gap-4">
        <CalendarsHead intro={intro} />
        <p className="card p-5 text-sm">
          {`${CALENDAR_WORDS.staffOnly} Your own hours: `}
          <AppLink href={`/clients/${clientId}/settings/my-availability`}>My availability</AppLink>
        </p>
      </section>
    );

  const [settings, deposits] = await Promise.all([getCalendarSettings(clientId), tab === "services" ? getDepositSettings(clientId) : null]);
  const base = `/clients/${clientId}/settings/calendars`;
  // Task R5b-1's busy times, then Task R5b-4's bookings into Google Calendar
  const busy = (
    <>
      <GoogleBusyNotice clientId={clientId} busy={settings.busy} admin />
      <GoogleWriteNotice clientId={clientId} state={settings.write} busy={settings.busy} invite={settings.preferences.googleInvite} />
    </>
  );
  return (
    <section aria-labelledby="calendars-title" className="flex min-w-0 flex-col gap-5">
      {tab === "calendars" ? (
        <CalendarList
          calendars={settings.calendars}
          data={{
            clientId, services: settings.services, schedules: settings.schedules, team: settings.team, businessHours: settings.businessHours,
            defaultZone: settings.defaultZone, defaultInterval: settings.preferences.slotIntervalMin, busy: settings.busy, fields: settings.fields,
            nextUp: settings.nextUp,
          }}
          bookingBase={settings.bookingBase}
          notice={busy}
          timeZone={client.timezone}
          now={new Date().toISOString()}
          intro={intro}
          base={base}
          servicesCount={settings.services.length}
          groupsCount={settings.groups.length}
          statusesCount={settings.statuses.custom.filter((s) => !s.archived).length}
        />
      ) : (
        <>
          <CalendarsHead intro={intro} />
          {busy}
          <CalendarTabs base={base} current={tab} counts={{ calendars: settings.calendars.length, services: settings.services.length, groups: settings.groups.length, statuses: settings.statuses.custom.filter((s) => !s.archived).length }} />
          <Panel tab={tab}>
            {tab === "services" && <Services clientId={clientId} services={settings.services} calendars={settings.calendars} deposits={deposits!} />}
            {tab === "groups" && <Groups clientId={clientId} groups={settings.groups} calendars={settings.calendars} groupBase={settings.groupBase} />}
            {tab === "statuses" && <Statuses clientId={clientId} statuses={settings.statuses} />}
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
            {tab === "preferences" && (
              <CalendarPreferences
                clientId={clientId}
                businessZone={client.timezone}
                preferences={settings.preferences}
                timeZones={settings.timeZones}
                pages={settings.calendars.filter((c) => hasBookingPage(c.type)).map((c) => ({ id: c.id, name: c.name, active: c.active }))}
              />
            )}
          </Panel>
        </>
      )}
    </section>
  );
}
