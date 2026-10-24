import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { CalendarWizard } from "@/components/calendars/calendar-wizard";

// Task R5a-2 fix round 1 (m4): Next swaps the step's fields while focus stays on the button, so the step line is a polite live region and
// a screen reader hears the new step.
test("the step line is announced when the step changes", () => {
  const data = { clientId: 7, services: [], schedules: [], team: [], businessHours: [], defaultZone: "America/Chicago", defaultInterval: 30, busy: { client: "none" as const, seen: [], account: null } };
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
