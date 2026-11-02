import "server-only";
import { listCalendars } from "@/lib/actions/calendars";
import { appUrl } from "@/lib/app-url";
import { busyOf, writeOf } from "@/lib/calendars/busy";
import { readStatuses, type Statuses } from "@/lib/calendars/statuses";
import { createServerSupabase } from "@/lib/supabase/server";
import { row, rows } from "./load";
import { getClientTeam } from "./team";

// Settings → Calendars and My availability (Task R5a-2): the client's calendars, services and schedules (listCalendars, through row-level
// security), its team, its business hours (a new schedule starts from them, EN372), its calendar preferences and the zones to choose from;
// Task R5b-1: its Google busy times (the Google connection and whom it last showed), read through row-level security as well; Task
// R5b-2: its contact fields (a booking page's questions) and its booking links' start; Task R5b-4: whether bookings go to Google Calendar;
// Task R5c-1: its groups (listCalendars) and who gets each round robin calendar's next booking.
export async function getCalendarSettings(clientId: number) {
  const supabase = await createServerSupabase();
  const [listed, team, hours, prefs, google, seen, fields, own, statuses] = await Promise.all([
    listCalendars({ clientId }),
    getClientTeam(clientId),
    supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", clientId).order("weekday").order("opens"),
    supabase.from("clients").select("timezone, calendar_timezone, calendar_week_start, calendar_slot_interval_min, calendar_google_busy, calendar_google_invite, booking_slug, calendar_default_id, booking_url").eq("id", clientId).single(),
    supabase.from("connections").select("status, scopes, account_ref").eq("client_id", clientId).eq("provider", "google").maybeSingle(),
    supabase.from("calendar_busy").select("user_id, seen").eq("client_id", clientId),
    // Task R5b-2: the contact fields a booking page may ask about
    supabase.from("field_definitions").select("key, label").eq("client_id", clientId).eq("object", "contact").order("position").order("id"),
    // Task R5c-3: who has their own Google, on or broken (nothing else of it)
    supabase.rpc("calendar_people_google", { p_client_id: clientId }),
    getStatuses(clientId), // Task R5d-4 (fix round 1, m6: with the rest, not after it)
  ]);
  if (!listed.ok) throw new Error(`could not load the calendars (${listed.error})`);
  const client = row(prefs, "load the calendar preferences")!; // .single(): a client it reaches (getClient ran first)
  // Task R5c-1: who gets each round robin calendar's next booking, in order (calendar_next_up counts its bookings)
  const robins = listed.data.calendars.filter((c) => c.type === "round_robin");
  const orders = await Promise.all(robins.map((c) => supabase.rpc("calendar_next_up", { p_calendar: c.id })));
  const nextUp = Object.fromEntries(robins.map((c, i) => [c.id, (row(orders[i]!, "load who gets the next booking") as string[] | null) ?? []]));
  return {
    ...listed.data,
    team,
    businessHours: rows(hours, "load the business hours"),
    preferences: {
      timeZone: client.calendar_timezone, weekStart: client.calendar_week_start === 1 ? (1 as const) : (0 as const), slotIntervalMin: client.calendar_slot_interval_min,
      googleBusy: client.calendar_google_busy,
      googleInvite: client.calendar_google_invite, // Task R5b-4 (EN412): "Invite the person booked to the Google event"
      defaultCalendarId: client.calendar_default_id, // Task R5b-3: the default booking page
      // fix round 1 (m5, EN410): the site of the booking link saved in Settings, Connections ("calendly.com"), the default until a calendar is picked
      savedSite: client.booking_url && URL.canParse(client.booking_url) ? new URL(client.booking_url).host : client.booking_url,
    },
    defaultZone: client.calendar_timezone ?? client.timezone,
    timeZones: [...Intl.supportedValuesOf("timeZone"), "UTC"],
    busy: busyOf(row(google, "load the Google connection"), rows(seen, "load the Google busy times"), client.calendar_google_busy, rows(own, "load who has their own Google")),
    write: writeOf(row(google, "load the Google connection")), // Task R5b-4: bookings added to Google Calendar
    fields: rows(fields, "load the contact fields"),
    bookingBase: appUrl(`/b/${client.booking_slug}/`), // Task R5b-2: the start of each personal calendar's booking link
    nextUp, // Task R5c-1
    groupBase: appUrl(`/b/${client.booking_slug}/g/`), // Task R5c-1: the start of each group's link
    statuses, // Task R5d-4: its own statuses and its names for the main ones
  };
}

/** Task R5d-4 (D23): the client's own appointment statuses and its names for the system ones, through row-level security. */
export async function getStatuses(clientId: number): Promise<Statuses> {
  const supabase = await createServerSupabase();
  const read = await supabase.from("appointment_statuses").select("id, status, custom, key, name, color, sort, archived_at").eq("client_id", clientId).order("sort").order("id");
  return readStatuses(rows(read, "load the statuses"));
}

/** Task R5d-1: whether the client takes deposits at booking now (its chosen provider is Stripe or Authorize.net, connected), and the state
 *  whose cap holds them (Settings, Payments). */
export async function getDepositSettings(clientId: number): Promise<{ ready: boolean; state: string | null }> {
  const supabase = await createServerSupabase();
  const [ready, settings] = await Promise.all([
    supabase.rpc("booking_pay_ready", { p_client_id: clientId }),
    supabase.from("payment_settings").select("deposit_state").eq("client_id", clientId).maybeSingle(),
  ]);
  if (ready.error) throw Object.assign(new Error("Could not read whether deposits can be taken"), { code: ready.error.code });
  return { ready: ready.data === true, state: row(settings, "load the payment settings")?.deposit_state ?? null };
}
