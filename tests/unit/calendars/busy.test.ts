import { expect, test } from "vitest";
import { busyOf, clientBusyWords, clientWriteWords, googleSyncWords, MY_CALENDAR_WORDS, myGoogleNotice, myGoogleOf, PERSON_BUSY_WORDS, personBusy, writeOf } from "@/lib/calendars/busy";
import { claimProblems } from "@/lib/funding/claims";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";

// Task R5b-1: Google busy times in words on Settings → Calendars and My availability, from the client's Google connection and what it last
// showed of each person.
const ANA = "11111111-1111-1111-1111-111111111111";
const BO = "22222222-2222-2222-2222-222222222222";
const connected = (scopes: string[]) => ({ status: "connected", scopes, account_ref: "owner@client.test" });

test("the client's state: none, on, reconnect (connected before busy times) and broken (Google stopped it)", () => {
  expect(busyOf(null, []).client).toBe("none");
  expect(busyOf({ status: "pending", scopes: [], account_ref: null }, []).client).toBe("none");
  expect(busyOf(connected([GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.calendar]), []).client).toBe("reconnect");
  expect(busyOf(connected([GOOGLE_SCOPES.calendar, GOOGLE_SCOPES.busy]), []).client).toBe("on");
  expect(busyOf({ status: "invalid", scopes: [GOOGLE_SCOPES.busy], account_ref: null }, []).client).toBe("broken");
});

test("a person is on only once Google showed their calendar; needs reconnect while the client does", () => {
  const on = busyOf(connected([GOOGLE_SCOPES.busy]), [{ user_id: ANA, seen: true }, { user_id: BO, seen: false }]);
  expect([personBusy(on, ANA), personBusy(on, BO), personBusy(on, "someone")]).toEqual(["on", "not_connected", "not_connected"]);
  const reconnect = busyOf(connected([GOOGLE_SCOPES.calendar]), [{ user_id: ANA, seen: true }]);
  expect(personBusy(reconnect, ANA)).toBe("reconnect");
  expect(personBusy(busyOf({ status: "invalid", scopes: [GOOGLE_SCOPES.busy], account_ref: null }, [{ user_id: ANA, seen: true }]), ANA)).toBe("reconnect");
  expect(personBusy(busyOf(null, [{ user_id: ANA, seen: true }]), ANA)).toBe("not_connected");
  expect(Object.values(PERSON_BUSY_WORDS)).toEqual(["Google busy times: on", "Google busy times: not connected", "Google busy times: needs reconnect", "Google busy times: off"]);
});

test("fix round 2, R2: the business's switch off wins over any connection; Settings says busy times are off", () => {
  for (const connection of [null, connected([GOOGLE_SCOPES.busy]), connected([]), { status: "invalid", scopes: [GOOGLE_SCOPES.busy], account_ref: null }]) {
    const off = busyOf(connection, [{ user_id: ANA, seen: true }], false);
    expect(off.client).toBe("off");
    expect(personBusy(off, ANA)).toBe("off");
  }
  expect(PERSON_BUSY_WORDS.off).toBe("Google busy times: off");
  const off = busyOf(connected([GOOGLE_SCOPES.busy]), [], false);
  expect(clientBusyWords(off, true)).toBe(
    'Busy times from Google are off for this business, so booking times come from each person\'s hours in the app only. Turn on "Block busy times from Google" in Preferences to use them.',
  );
  expect(clientBusyWords(off, false)).toMatch(/An owner or admin can turn them on\.$/);
  for (const admin of [true, false]) expect(claimProblems(clientBusyWords(off, admin))).toEqual([]);
});

test("the client's line says plainly where booking times come from, names the account, and tells staff whom to ask", () => {
  const on = busyOf(connected([GOOGLE_SCOPES.busy]), []);
  expect(clientBusyWords(on, true)).toContain("read through owner@client.test");
  expect(clientBusyWords(busyOf(connected([]), []), true)).toBe("Reconnect Google to block busy times. Until then, booking times come from each person's hours in the app only.");
  expect(clientBusyWords(busyOf(null, []), false)).toBe(
    "Booking times come from each person's hours in the app only. Connect Google to keep busy times in Google Calendar out of them. Ask an owner or admin to connect Google.",
  );
  const broken = busyOf({ status: "invalid", scopes: [GOOGLE_SCOPES.busy], account_ref: null }, []);
  expect(clientBusyWords(broken, true)).toContain("Until it is fixed, booking times come from each person's hours in the app only.");
  expect(clientBusyWords(broken, false)).toMatch(/Ask an owner or admin to connect Google again\.$/);
  for (const busy of [on, broken, busyOf(null, []), busyOf(connected([]), [])])
    for (const admin of [true, false]) expect(claimProblems(clientBusyWords(busy, admin))).toEqual([]);
});

// Task R5b-4: bookings added to Google Calendar, on Settings → Calendars (the client) and on the opened appointment.
test("write-back's state: none, on (calendar events allowed), reconnect (connected without them) and broken (Google stopped it)", () => {
  expect(writeOf(null)).toBe("none");
  expect(writeOf({ status: "pending", scopes: [GOOGLE_SCOPES.calendar] })).toBe("none");
  expect(writeOf(connected([GOOGLE_SCOPES.calendar]))).toBe("on");
  expect(writeOf(connected([GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.busy]))).toBe("reconnect");
  expect(writeOf({ status: "invalid", scopes: [GOOGLE_SCOPES.calendar] })).toBe("broken");
});

test("write-back in words: off says so plainly, on names the account and the invite", () => {
  for (const state of ["none", "reconnect", "broken"] as const) {
    expect(clientWriteWords(state, "owner@client.test", false)).toBe("Bookings are not added to Google Calendar: connect Google with calendar access.");
  }
  expect(clientWriteWords("on", "owner@client.test", false)).toBe(
    "Bookings made in the app are added to the Google Calendar of owner@client.test, with the name of the person booked when it is someone else.",
  );
  expect(clientWriteWords("on", null, true)).toBe(
    "Bookings made in the app are added to the Google Calendar of the connected Google account, with the name of the person booked when it is someone else. The person booked is invited by Google too.",
  );
  for (const state of ["none", "reconnect", "broken", "on"] as const) expect(claimProblems(clientWriteWords(state, "owner@client.test", true))).toEqual([]);
});

test("an appointment's Google line: added, on its way, removed, why not, and nothing while write-back is off", () => {
  expect(googleSyncWords({ google_sync: "synced", google_event_id: "trb1a2", google_sync_code: null })).toBe("Added to Google Calendar");
  expect(googleSyncWords({ google_sync: "synced", google_event_id: null, google_sync_code: null })).toBe("Removed from Google Calendar");
  expect(googleSyncWords({ google_sync: "pending", google_event_id: null, google_sync_code: null })).toBe("Being added to Google Calendar");
  expect(googleSyncWords({ google_sync: "pending", google_event_id: "trb1a2", google_sync_code: "CALENDAR_RATE_LIMIT" })).toBe("Being updated in Google Calendar");
  expect(googleSyncWords({ google_sync: "failed", google_event_id: null, google_sync_code: "CALENDAR_WRITE_403" })).toBe(
    "Not in Google Calendar: Google refused it. Connect Google again with calendar access.",
  );
  expect(googleSyncWords({ google_sync: "failed", google_event_id: null, google_sync_code: "CALENDAR_HTTP_400" })).toBe("Not in Google Calendar: Google did not take it.");
  expect(googleSyncWords({ google_sync: "off", google_event_id: null, google_sync_code: "NO_SCOPE" })).toBeNull();
  // fix round 1 (M5): staff cannot connect Google, so they are sent to an owner or admin
  expect(googleSyncWords({ google_sync: "failed", google_event_id: null, google_sync_code: "CALENDAR_WRITE_403" }, false)).toBe(
    "Not in Google Calendar: Google refused it. Ask an owner or admin to connect Google again.",
  );
  expect(googleSyncWords({ google_sync: "failed", google_event_id: null, google_sync_code: "CALENDAR_HTTP_400" }, false)).toBe("Not in Google Calendar: Google did not take it.");
  expect(googleSyncWords({ google_sync: null, google_event_id: null, google_sync_code: null })).toBeNull();
});

// Task R5c-3: a person's own Google, as the people screens and Settings → My calendar say it
test("someone with their own Google is on while it works, needs reconnecting once Google stopped it, off with the business's switch", () => {
  const connected = { status: "connected", scopes: [GOOGLE_SCOPES.busy, GOOGLE_SCOPES.calendar], account_ref: "owner@example.test" };
  const own = [{ user_id: "u1", state: "on" }, { user_id: "u2", state: "broken" }];
  for (const connection of [connected, null, { ...connected, status: "invalid" }]) {
    const busy = busyOf(connection, [], true, own);
    expect(personBusy(busy, "u1")).toBe("on");
    expect(personBusy(busy, "u2")).toBe("reconnect");
  }
  expect(personBusy(busyOf(null, [], true, own), "u3")).toBe("not_connected"); // no Google of their own or the business's
  expect(personBusy(busyOf(connected, [], false, own), "u1")).toBe("off");
});

test("My calendar: none, connected or broken; the callback's outcome in words", () => {
  expect(myGoogleOf(null)).toEqual({ state: "none" });
  expect(myGoogleOf({ status: "connected", scopes: [GOOGLE_SCOPES.calendar], account_ref: "sam@gmail.test" })).toEqual({ state: "on", account: "sam@gmail.test" });
  expect(myGoogleOf({ status: "connected", scopes: [], account_ref: "sam@gmail.test" })).toEqual({ state: "broken", account: "sam@gmail.test" });
  expect(myGoogleOf({ status: "invalid", scopes: [GOOGLE_SCOPES.calendar], account_ref: null })).toEqual({ state: "broken", account: null });
  expect(myGoogleNotice({ connected: "google" })).toEqual({ kind: "status", text: "Your Google Calendar is connected." });
  expect(myGoogleNotice({ error: "denied" })?.kind).toBe("alert");
  expect(myGoogleNotice({ error: "constructor" })).toBeNull();
  expect(myGoogleNotice({})).toBeNull();
  const words = [MY_CALENDAR_WORDS.intro, MY_CALENDAR_WORDS.broken, MY_CALENDAR_WORDS.on("sam@gmail.test"), MY_CALENDAR_WORDS.fallback("on", null), MY_CALENDAR_WORDS.fallback("none", null),
    MY_CALENDAR_WORDS.confirmTitle, MY_CALENDAR_WORDS.confirmBody, MY_CALENDAR_WORDS.disconnected];
  // fix round (EN497 M5): Disconnect says that bookings already in Google stay there and stop updating, before and after
  for (const w of [MY_CALENDAR_WORDS.confirmBody, MY_CALENDAR_WORDS.disconnected]) expect(w).toContain("stay there and stop updating");
  for (const w of words) expect(claimProblems(w), w).toEqual([]);
});
