import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FakeSupabase } from "../actions/fake-supabase";

// C469 (Task F1-2h; merge-f1-2g-report.md): the portal's steps 2 and 3 are checked on the client's calendar, as the page checks them
// (application-steps.tsx takes the client's today), never on UTC's. A fixed clock on each side of UTC midnight for a Chicago client: at
// 00:30Z on Nov 10 it is 18:30 on Nov 9 in Chicago, so Nov 9 is still "today" there, and on Dec 1 at 00:30Z December has not started there.
const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => admin.client }));

import { POST } from "@/app/(public)/d/[token]/answers/route";

const APP = "http://localhost:3100";
const TOKEN = "Portal_answers_fixture_token".padEnd(43, "0");
const fake = new FakeSupabase();
const CHICAGO = { link_id: 3, client_id: 7, contact_id: 11, opportunity_id: 13, business: "Trifecta Funding", timezone: "America/Chicago" };
const STEP3 = { amount_cents: 5_000_000, use_of_funds: "A second oven", kind: "Term loan", business_purpose: true };
const STEP2 = { legal_name: "Dee Bakery LLC", entity_type: "LLC", industry: "Bakery", state: "IL", monthly_sales_cents: 4_200_000, existing_advances: 0, credit_range: "700-749", owners: [] };

beforeEach(() => {
  fake.reset();
  admin.client = fake.client();
  fake.ok("rpc.document_link_resolve", [CHICAGO]);
  fake.ok("rpc.link_application_answers", null);
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

async function post(body: unknown) {
  const text = JSON.stringify(body);
  const reply = await POST(
    new Request(`${APP}/d/${TOKEN}/answers`, { method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) } }),
    { params: Promise.resolve({ token: TOKEN }) },
  );
  return { status: reply.status, body: await reply.json() };
}

for (const clock of ["2026-11-09T23:30:00Z", "2026-11-10T00:30:00Z"]) {
  test(`C469: at ${clock}, step 3 takes Chicago's today (Nov 9) as the earliest "needed by", and refuses Nov 8`, async () => {
    vi.setSystemTime(new Date(clock));
    expect(await post({ step: 3, answers: { ...STEP3, needed_by: "2026-11-09" } })).toEqual({ status: 200, body: { ok: true } });
    expect(await post({ step: 3, answers: { ...STEP3, needed_by: "2026-11-08" } })).toMatchObject({ status: 400, body: { error: "invalid", fieldErrors: { needed_by: "Choose a date from today on" } } });
  });
}

for (const [clock, november] of [["2026-11-30T23:30:00Z", "2026-11"], ["2026-12-01T00:30:00Z", "2026-11"]] as const) {
  test(`C469: at ${clock}, step 2 takes Chicago's month (${november}) as the newest month a business can have started`, async () => {
    vi.setSystemTime(new Date(clock));
    expect(await post({ step: 2, answers: { ...STEP2, started: november } })).toEqual({ status: 200, body: { ok: true } });
    expect(await post({ step: 2, answers: { ...STEP2, started: "2026-12" } })).toMatchObject({ status: 400, body: { error: "invalid", fieldErrors: { started: "Choose a month that has started" } } });
  });
}
