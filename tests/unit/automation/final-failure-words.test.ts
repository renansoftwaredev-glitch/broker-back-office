import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { EmailCard } from "@/components/results-panels";
import { SigningEvents } from "@/components/signing-events";
import { finalText, reasonText } from "@/lib/automation/describe";

// Task 92-10b fix round 1 (N6): a failure that has stopped does not end ", so it tries again" (C106). Outside the builder, the monthly
// results email and a signing request's events say the same words as the run log.
test("finalText drops 'so it tries again' from a reason once nothing will try again", () => {
  expect(reasonText("DB_40001")).toBe("the database was busy, so it tries again");
  expect(finalText("DB_40001")).toBe("the database was busy");
  expect(finalText("GHL_UNREACHABLE")).toBe("GoHighLevel could not be reached");
});

test("the monthly results email that could not be sent says why without 'so it tries again'", () => {
  const email = { sender: true, demo: false, owner: true, emailed: true, lastSentAt: null, alertClientId: 7, alertClientName: "Acme", last: { month: "2026-09-01", status: "failed", code: "DB_40001" } };
  const html = renderToStaticMarkup(EmailCard({ clientId: 7, email, timeZone: "America/Chicago" }));
  expect(html).toContain("results email could not be sent: the database was busy.");
  expect(html).not.toContain("tries again");
});

test("a signing request's event that stopped says why without 'so it tries again'", () => {
  const html = renderToStaticMarkup(SigningEvents({ events: [{ kind: "email_blocked", at: "2026-10-09T14:02:00Z", ip: null, user_agent: null, detail: { code: "DB_40001" } }], timeZone: "UTC" }));
  expect(html).toContain(": the database was busy</span>");
  expect(html).not.toContain("tries again");
});
