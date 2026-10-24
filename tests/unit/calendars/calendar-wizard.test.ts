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
