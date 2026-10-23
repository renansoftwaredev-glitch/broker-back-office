import "server-only";
import { listCalendars } from "@/lib/actions/calendars";
import { createServerSupabase } from "@/lib/supabase/server";
import { row, rows } from "./load";
import { getClientTeam } from "./team";

// Settings → Calendars and My availability (Task R5a-2): the client's calendars, services and schedules (listCalendars, through row-level
// security), its team, its business hours (a new schedule starts from them, EN372), its calendar preferences and the zones to choose from.
export async function getCalendarSettings(clientId: number) {
  const supabase = await createServerSupabase();
  const [listed, team, hours, prefs] = await Promise.all([
    listCalendars({ clientId }),
    getClientTeam(clientId),
    supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", clientId).order("weekday").order("opens"),
    supabase.from("clients").select("timezone, calendar_timezone, calendar_week_start, calendar_slot_interval_min").eq("id", clientId).single(),
  ]);
  if (!listed.ok) throw new Error(`could not load the calendars (${listed.error})`);
  const client = row(prefs, "load the calendar preferences")!; // .single(): a client it reaches (getClient ran first)
  return {
    ...listed.data,
    team,
    businessHours: rows(hours, "load the business hours"),
    preferences: { timeZone: client.calendar_timezone, weekStart: client.calendar_week_start === 1 ? (1 as const) : (0 as const), slotIntervalMin: client.calendar_slot_interval_min },
    defaultZone: client.calendar_timezone ?? client.timezone,
    timeZones: [...Intl.supportedValuesOf("timeZone"), "UTC"],
  };
}
