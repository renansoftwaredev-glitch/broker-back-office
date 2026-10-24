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
  const data = { clientId: 7, services: [], schedules: [], team: [], businessHours: [], defaultZone: "America/Chicago", defaultInterval: 30, busy: { client: "none" as const, seen: [], account: null } };
  const html = renderToStaticMarkup(
    createElement(CalendarList, {
      calendars: [calendar as never], data, timeZone: "America/Chicago", now: "2026-10-23T12:00:00Z", intro: "", base: "/clients/7/settings/calendars", servicesCount: 0,
    }),
  );
  for (const [label, all] of [["Status", "All statuses"], ["Type", "All types"], ["Owner", "Anyone"]])
    expect(html).toMatch(new RegExp(`<select aria-label="${label}"[^>]*><option value=""[^>]*>${all}</option>`));
});
