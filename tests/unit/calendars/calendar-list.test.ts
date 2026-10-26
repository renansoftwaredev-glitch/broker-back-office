import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
import { CalendarList } from "@/components/calendars/calendar-list";

// Task R5a-2 fix round 1 (m5): a filter that is not set reads as "Status, All statuses", never "Status, Status".
test("each filter is named by its label and its empty choice says it shows them all", () => {
  const calendar = {
    id: 9, name: "Diagnostic visit", slug: "diagnostic-visit", type: "round_robin", owner_user_id: null, members: [], color: "blue", active: true,
    updated_at: "2026-10-23T12:00:00Z", duration_min: 60, service_id: null,
  };
  const data = { clientId: 7, services: [], schedules: [], team: [], businessHours: [], defaultZone: "America/Chicago", defaultInterval: 30, busy: { client: "none" as const, seen: [], account: null }, fields: [] };
  const html = renderToStaticMarkup(
    createElement(CalendarList, {
      calendars: [calendar as never], data, timeZone: "America/Chicago", now: "2026-10-23T12:00:00Z", intro: "", base: "/clients/7/settings/calendars", servicesCount: 0,
      bookingBase: "https://app.example.test/b/northside/",
    }),
  );
  for (const [label, all] of [["Status", "All statuses"], ["Type", "All types"], ["Owner", "Anyone"]])
    expect(html).toMatch(new RegExp(`<select aria-label="${label}"[^>]*><option value=""[^>]*>${all}</option>`));
});

// Task R5b-2: a personal calendar's booking link is under its name (Copy link copies it); Task R5c-1: a round robin one has its link too;
// class and service menu calendars get theirs later, so they still say so.
test("personal and round robin calendars show their booking links; a class one says its page is coming", () => {
  const row = (id: number, slug: string, type: string) => ({
    id, name: slug, slug, type, owner_user_id: type === "personal" ? "11111111-1111-1111-1111-111111111111" : null, members: [], color: "blue", active: true,
    updated_at: "2026-10-23T12:00:00Z", duration_min: 60, service_id: null,
  });
  const data = { clientId: 7, services: [], schedules: [], team: [], businessHours: [], defaultZone: "America/Chicago", defaultInterval: 30, busy: { client: "none" as const, seen: [], account: null }, fields: [] };
  const html = renderToStaticMarkup(
    createElement(CalendarList, {
      calendars: [row(1, "install-estimate", "personal"), row(2, "team-visits", "round_robin"), row(3, "yoga", "class")] as never, data, timeZone: "America/Chicago",
      now: "2026-10-23T12:00:00Z", intro: "", base: "/clients/7/settings/calendars", servicesCount: 0, bookingBase: "https://app.example.test/b/northside/",
    }),
  );
  expect(html).toMatch(/<a href="https:\/\/app\.example\.test\/b\/northside\/install-estimate"[^>]*>app\.example\.test\/b\/northside\/install-estimate<\/a>/);
  expect(html).toMatch(/<a href="https:\/\/app\.example\.test\/b\/northside\/team-visits"[^>]*>/);
  expect(html.match(/Booking page coming soon/g)).toHaveLength(1);
});

// Task R5c-1 fix round 1 (m12): in a group's list of calendars, a calendar that takes no bookings says why
test("a group's calendar that books nothing says why: off, nobody on it, or its page not built yet", async () => {
  const { groupCalendarNote } = await import("@/components/calendars/groups");
  const cal = (type: string, active: boolean, members: number) => ({ type, active, members: Array.from({ length: members }, () => ({})) }) as never;
  expect([cal("round_robin", true, 2), cal("personal", true, 1)].map(groupCalendarNote)).toEqual([null, null]);
  expect(groupCalendarNote(cal("round_robin", true, 0))).toBe("Add people so customers can book this calendar");
  expect(groupCalendarNote(cal("class", true, 2))).toBe("Booking page coming soon");
  expect(groupCalendarNote(cal("personal", false, 1))).toBe("Off");
});
