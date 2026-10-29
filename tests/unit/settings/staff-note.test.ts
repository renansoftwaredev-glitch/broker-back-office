import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

// Task R5a-2 fix round 1 (m6): staff read Settings without changing them, except their own My availability and My calls, where the
// read-only line would contradict the page.
const at = vi.hoisted(() => ({ segment: null as string | null, role: "staff" }));
vi.mock("next/navigation", () => ({ usePathname: () => `/clients/7/settings${at.segment ? `/${at.segment}` : ""}`, useSelectedLayoutSegment: () => at.segment }));
vi.mock("@/lib/data/load", () => ({
  parseId: (raw: string) => Number(raw),
  getMemberRoles: async () => [{ agency_id: 1, role: at.role }],
  getClient: async () => ({ id: 7, agency_id: 1, pack_key: "hvac" }),
  canManageBilling: (roles: { role: string }[]) => roles.some((m) => m.role === "owner" || m.role === "admin"),
  getOwnAccount: async () => false, // Task R6c-2 fix round 1: the layout asks whether the account is Trifecta's own (an hvac client never is)
}));
import SettingsLayout from "@/app/(app)/clients/[clientId]/settings/layout";

const LINE = "Only owners and admins can change them.";
const html = async () =>
  renderToStaticMarkup(await SettingsLayout({ children: null, params: Promise.resolve({ clientId: "7" }) } as Parameters<typeof SettingsLayout>[0]));

beforeEach(() => {
  at.role = "staff";
});

test("staff see the read-only line on the business's settings, not on their own hours, alerts or calls", async () => {
  for (const segment of [null, "fields", "calendars"]) {
    at.segment = segment;
    expect(await html()).toContain(LINE);
  }
  for (const segment of ["my-availability", "my-alerts", "my-calls"]) {
    at.segment = segment;
    expect(await html()).not.toContain(LINE);
  }
  at.role = "owner";
  at.segment = "fields";
  expect(await html()).not.toContain(LINE);
});
