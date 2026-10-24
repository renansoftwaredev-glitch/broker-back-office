import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
import { ScheduleDialog } from "@/components/calendars/schedules";

// Task R5a-2 fix round 1 (I1): "Whose hours" is chosen when a schedule is made, never changed after (a calendar may book its person on it).
const SAM = "44444444-4444-4444-4444-444444444444";
const html = (schedule: Parameters<typeof ScheduleDialog>[0]["schedule"]) =>
  renderToStaticMarkup(
    createElement(ScheduleDialog, {
      dialog: { current: null }, clientId: 7, schedule, team: [{ userId: SAM, email: "sam@example.com", role: "staff" }], me: null, start: [],
      defaultZone: "America/Chicago", timeZones: ["America/Chicago"], onClose: () => undefined, onDone: () => undefined,
    }),
  );

test("a new schedule asks whose hours they are; editing one does not", () => {
  expect(html(null)).toContain("Whose hours");
  const edit = html({ id: 3, name: "Sam's week", timezone: "America/Chicago", owner_user_id: SAM, rules: [], overrides: [] });
  expect(edit).toContain("Edit Sam&#x27;s week");
  expect(edit).not.toContain("Whose hours");
  expect(edit).not.toContain('id="sch-owner"');
});
