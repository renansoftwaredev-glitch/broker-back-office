import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FakeSupabase } from "../actions/fake-supabase";
import MORE from "../../fixtures/funding/step2-more.json";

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
const STEP2 = { legal_name: "Dee Bakery LLC", entity_type: "LLC", industry: "Bakery", state: "IL", monthly_sales_cents: 4_200_000, credit_range: "700-749", owners: [], ...MORE };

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

// Task F2-C1 (funding F-2 spec §6.2): step 2 sends the new answers as the schema shapes them; step 4 sends the home address
test("F2-C1: step 2 sends the rows, the count they make and the host of the website to link_application_answers", async () => {
  vi.setSystemTime(new Date("2026-11-16T15:00:00Z"));
  const rows = [{ lender: "Summit Ridge Capital", balance_cents: 1_420_000 }, { lender: "Cedar Funding", balance_cents: 500_000, payment_cents: 21_000, payment_every: "daily" }];
  expect(await post({ step: 2, answers: { ...STEP2, started: "2023-09", website: "https://www.deebakery.com/menu", has_advances: true, advances: rows } })).toEqual({ status: 200, body: { ok: true } });
  const sent = (fake.one("rpc.link_application_answers").payload as { p_step: number; p_answers: Record<string, unknown> });
  expect(sent.p_step).toBe(2);
  expect(sent.p_answers).toMatchObject({ website: "deebakery.com", existing_advances: 2, advances: [{ lender: "Summit Ridge Capital", payment_cents: null, payment_every: null }, { lender: "Cedar Funding", payment_every: "daily" }] });
});

test("F2-C1: step 4 is the home address, checked by its schema; a bad ZIP is refused before the database", async () => {
  vi.setSystemTime(new Date("2026-11-16T15:00:00Z"));
  const home = { home_street: "8 Elm Place", home_city: "Chicago", home_state: "IL", home_zip: "60614", home_phone: "" };
  expect(await post({ step: 4, answers: home })).toEqual({ status: 200, body: { ok: true } });
  expect((fake.one("rpc.link_application_answers").payload as { p_step: number; p_answers: unknown })).toMatchObject({ p_step: 4, p_answers: { ...home, home_phone: null } });
  expect(await post({ step: 4, answers: { ...home, home_zip: "606" } })).toMatchObject({ status: 400, body: { error: "invalid", fieldErrors: { home_zip: "Enter a 5-digit ZIP code" } } });
  expect(fake.all("rpc.link_application_answers")).toHaveLength(1);
  expect(await post({ step: 5, answers: home })).toMatchObject({ status: 400 });
});

test("F2-C1: a full step 2, four advances and three owners at their longest still fit the body the route takes", async () => {
  vi.setSystemTime(new Date("2026-11-16T15:00:00Z"));
  const long = (n: number) => "é".repeat(n); // two bytes each in UTF-8
  const owner = { name: long(100), email: `${"a".repeat(240)}@example.test`, ownership_percent: 20 };
  const row = { lender: long(120), balance_cents: 100_000_000_000, payment_cents: 100_000_000_000, payment_every: "every_2_weeks" };
  const answers = {
    ...STEP2, started: "2023-09", legal_name: long(200), dba: long(200), industry: long(100), business_street: long(200), business_city: long(100),
    landlord_name: long(120), landlord_contact: long(100), website: `${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.com`, owners: [owner, owner, owner],
    has_advances: true, advances: [row, row, row, row],
  };
  expect(await post({ step: 2, answers })).toEqual({ status: 200, body: { ok: true } });
});
