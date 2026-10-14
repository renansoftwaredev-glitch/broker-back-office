// Task 86 fix round 1: a deal's owner line on a contact's timeline names the deal (review M1, at render time; the stored line does not),
// and each open task's edit disclosure is named after its task (review M2).
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { TaskList, Timeline } from "@/components/contact-sections";

const at = "2026-10-13T15:00:00Z";

test("a deal owner line is led by the deal's name; other lines and unknown deals are left as stored", () => {
  const html = renderToStaticMarkup(
    Timeline({
      activities: [
        { id: 1, type: "system", body: { text: "Deal owner changed to s@example.test" }, created_at: at, opportunity_id: 9 },
        { id: 2, type: "system", body: { text: "Owner removed" }, created_at: at, opportunity_id: null },
        { id: 3, type: "system", body: { text: "Deal owner removed" }, created_at: at, opportunity_id: 77 },
      ],
      timeZone: "UTC",
      dealNames: new Map([[9, "Furnace replacement"]]),
    }),
  );
  expect(html).toContain("Furnace replacement: Deal owner changed to s@example.test");
  expect(html).toContain(">Owner removed<");
  expect(html).toContain(">Deal owner removed<"); // a deal not in the map: the line as stored
});

test("each open task's edit disclosure is named after the task", () => {
  const html = renderToStaticMarkup(
    TaskList({
      tasks: [
        { id: 1, title: "Call Pat", due_at: null, done_at: null, assignee_user_id: null },
        { id: 2, title: "Done one", due_at: null, done_at: at, assignee_user_id: null },
      ],
      timeZone: "UTC",
      empty: "None",
      clientId: 7,
      team: [],
    }),
  );
  expect(html).toContain('aria-label="Edit Call Pat"'); // the visible word stays "Edit", so the title is not shown twice
  expect(html).not.toContain("Edit Done one");
});
