import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { CalendarWizard } from "@/components/calendars/calendar-wizard";

// Task R5a-2 fix round 1 (m4): Next swaps the step's fields while focus stays on the button, so the step line is a polite live region and
// a screen reader hears the new step.
test("the step line is announced when the step changes", () => {
  const data = { clientId: 7, services: [], schedules: [], team: [], businessHours: [], defaultZone: "America/Chicago", defaultInterval: 30, busy: { client: "none" as const, seen: [], account: null }, fields: [] };
  const html = renderToStaticMarkup(
    createElement(CalendarWizard, { dialog: { current: null }, calendar: null, startStep: 1, data, onDone: () => undefined, onClose: () => undefined }),
  );
  expect(html).toMatch(/<p aria-live="polite"[^>]*>Step 1 of 4 · /);
});

// Task R5b-1 fix round 1 (m7): each person's Google busy times are read with their checkbox (aria-describedby), and the chosen person of a
// personal calendar's with the "Whose calendar" field (its hint).
test("each person's Google busy times are tied to their checkbox, and to Whose calendar", () => {
  const ana = "11111111-1111-1111-1111-111111111111";
  const bo = "22222222-2222-2222-2222-222222222222";
  const data = {
    clientId: 7, services: [], schedules: [], businessHours: [], defaultZone: "America/Chicago", defaultInterval: 30,
    team: [{ userId: ana, email: "ana@example.test", role: "owner" as const }, { userId: bo, email: "bo@example.test", role: "staff" as const }],
    busy: { client: "on" as const, seen: [ana], account: "ana@example.test" },
    fields: [],
  };
  const calendar = (type: string, owner: string | null) =>
    ({
      id: 9, name: "Visits", slug: "visits", type, owner_user_id: owner, members: [], color: "blue", active: true, description: null, service_id: null,
      duration_min: 60, location_kind: "in_person", location_text: null, slot_interval_min: 30, buffer_before_min: 0, buffer_after_min: 0,
      min_notice_min: 0, max_days_ahead: 60, daily_cap: null,
    }) as never;
  const render = (type: string, owner: string | null) =>
    renderToStaticMarkup(createElement(CalendarWizard, { dialog: { current: null }, calendar: calendar(type, owner), startStep: 3, data, onDone: () => undefined, onClose: () => undefined }));
  const menu = render("service_menu", null);
  for (const [id, words] of [[ana, "Google busy times: on"], [bo, "Google busy times: not connected"]]) {
    expect(menu).toMatch(new RegExp(`<input type="checkbox"[^>]*aria-describedby="cal-busy-${id}"`));
    expect(menu).toContain(`<span id="cal-busy-${id}" class="meta basis-full pl-6">${words}</span>`);
  }
  const personal = render("personal", bo);
  expect(personal).toMatch(/<select[^>]*aria-describedby="cal-owner-hint"/);
  expect(personal).toContain('<p id="cal-owner-hint" class="text-sm text-muted-foreground">Google busy times: not connected</p>');
});

// Task R5b-2: the booking rules step holds the booking page's three switches (search engines off, confirm new bookers off and started-booking
// leads on for a new calendar) and the questions it asks, at most 5 of the client's contact fields.
test("the booking rules step: the page's switches and its questions", () => {
  const fields = Array.from({ length: 6 }, (_, i) => ({ key: `f${i}`, label: `Field ${i}` }));
  const data = { clientId: 7, services: [], schedules: [], team: [], businessHours: [], defaultZone: "America/Chicago", defaultInterval: 30, busy: { client: "none" as const, seen: [], account: null }, fields };
  const fresh = renderToStaticMarkup(createElement(CalendarWizard, { dialog: { current: null }, calendar: null, startStep: 4, data, onDone: () => undefined, onClose: () => undefined }));
  const box = (html: string, id: string) => new RegExp(`<input id="${id}" type="checkbox"[^>]*>`).exec(html)?.[0] ?? "";
  expect([box(fresh, "cal-listed"), box(fresh, "cal-confirm"), box(fresh, "cal-leads")].map((b) => b.includes('checked=""'))).toEqual([false, false, true]);
  expect(fresh).toContain("Let search engines list this page");
  expect(fresh).toMatch(/aria-describedby="cal-listed-hint"/);
  const calendar = {
    id: 9, name: "Visits", slug: "visits", type: "personal", owner_user_id: null, members: [], color: "blue", active: true, description: null, service_id: null,
    duration_min: 60, location_kind: "in_person", location_text: null, slot_interval_min: 30, buffer_before_min: 0, buffer_after_min: 0, min_notice_min: 0,
    max_days_ahead: 60, daily_cap: null, search_listed: true, confirm_new_bookers: true, started_leads: false, questions: ["f0", "f1", "f2", "f3", "f4"],
  } as never;
  const saved = renderToStaticMarkup(createElement(CalendarWizard, { dialog: { current: null }, calendar, startStep: 4, data, onDone: () => undefined, onClose: () => undefined }));
  expect([box(saved, "cal-listed"), box(saved, "cal-confirm"), box(saved, "cal-leads")].map((b) => b.includes('checked=""'))).toEqual([true, true, false]);
  // five chosen: the sixth cannot be ticked
  expect(saved.match(/<input type="checkbox"[^>]*checked=""[^>]*>Field \d/g)).toHaveLength(5);
  expect(saved).toMatch(/<input type="checkbox"[^>]*disabled=""[^>]*>Field 5/);
});

// Task R5c-1: a round robin calendar's people step: each person's priority (High, Medium, Low) and daily max, the mode switch with one
// plain sentence on each mode, and the "Who gets the next booking" line (the saved order, from calendar_next_up).
test("round robin: priorities, daily max, the two modes and who gets the next booking", () => {
  const ana = "11111111-1111-1111-1111-111111111111";
  const bo = "22222222-2222-2222-2222-222222222222";
  const data = {
    clientId: 7, services: [], businessHours: [], defaultZone: "America/Chicago", defaultInterval: 30, fields: [],
    schedules: [{ id: 4, name: "Ana's hours", timezone: "America/Chicago", owner_user_id: ana, rules: [], overrides: [] }, { id: 5, name: "Bo's hours", timezone: "America/Chicago", owner_user_id: bo, rules: [], overrides: [] }],
    team: [{ userId: ana, email: "ana@example.test", role: "owner" as const }, { userId: bo, email: "bo@example.test", role: "staff" as const }],
    busy: { client: "none" as const, seen: [], account: null },
    nextUp: { 9: [bo, ana] },
  };
  const calendar = {
    id: 9, name: "Visits", slug: "visits", type: "round_robin", owner_user_id: null, color: "blue", active: true, description: null, service_id: null,
    duration_min: 60, location_kind: "in_person", location_text: null, slot_interval_min: 30, buffer_before_min: 0, buffer_after_min: 0, min_notice_min: 0,
    max_days_ahead: 60, daily_cap: null, rr_mode: "equal",
    members: [{ calendar_id: 9, user_id: ana, schedule_id: 4, priority: 1, daily_max: null }, { calendar_id: 9, user_id: bo, schedule_id: 5, priority: 3, daily_max: 4 }],
  } as never;
  const html = renderToStaticMarkup(createElement(CalendarWizard, { dialog: { current: null }, calendar, startStep: 3, data, onDone: () => undefined, onClose: () => undefined }));
  // the mode: two radios, each with its sentence, equal chosen
  expect(html).toMatch(/<input type="radio"[^>]*name="rr-mode" checked="" value="equal"/);
  expect(html).toContain("Everyone gets the same number of bookings over time, and someone who joins starts level with the one who has the fewest.");
  expect(html).toContain("The free person with the highest priority gets it, and a tie goes to whoever had fewer bookings here in the last 30 days.");
  // each person's priority and daily max, named for them
  expect(html).toMatch(/<select id="cal-priority-22222222-2222-2222-2222-222222222222"[^>]*aria-label="Priority of bo@example.test"/);
  expect(html).toMatch(/<option value="3" selected="">Low<\/option>/);
  expect(html).toMatch(/<input[^>]*id="cal-max-22222222-2222-2222-2222-222222222222"[^>]*value="4"/);
  // fix round 1 (m5): each control has a label people see, filled or not
  expect(html).toContain('<label for="cal-priority-22222222-2222-2222-2222-222222222222" class="text-xs font-medium text-muted-foreground">Priority</label>');
  expect(html).toContain('<label for="cal-max-22222222-2222-2222-2222-222222222222" class="text-xs font-medium text-muted-foreground">Most a day</label>');
  expect(html).toContain("Who gets the next booking: bo@example.test, if free at the time booked; then ana@example.test.");
  expect(html).toContain("The booking page never names who will take a booking; the confirmation says who.");
  // a new round robin calendar: the order from its priorities (nobody has a booking yet)
  const fresh = renderToStaticMarkup(createElement(CalendarWizard, { dialog: { current: null }, calendar: null, startStep: 3, data, onDone: () => undefined, onClose: () => undefined }));
  expect(fresh).not.toContain("Who gets the next booking");
});
