import { expect, test } from "vitest";
import { busyOf, clientBusyWords, PERSON_BUSY_WORDS, personBusy } from "@/lib/calendars/busy";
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
  expect(Object.values(PERSON_BUSY_WORDS)).toEqual(["Google busy times: on", "Google busy times: not connected", "Google busy times: needs reconnect"]);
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
