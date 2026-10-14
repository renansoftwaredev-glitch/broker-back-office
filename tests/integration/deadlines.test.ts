// State deadlines (engine Task 90) against the local Supabase: the database's deadlines are the ones in state-rules.json, and with a fixed
// clock the job alerts each owner 60, 30 and 7 days before Texas's registration date, once per mark, makes one task for the first owner,
// and stops once an owner records the registration.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { STATE_DEADLINES } from "@/lib/funding/deadlines";
import { stateName } from "@/lib/funding/rules";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let first: Member;
let second: Member;
let clientId = 0;

const run = (today: string) =>
  (superuserQuery(`select private.state_deadline_alerts('${today}', ${Number(clientId)}) as n`)[0] as { n: number }).n;
const alerts = async (member: Member) =>
  ok(await member.client.from("notifications").select("text, link").eq("client_id", clientId).like("engine_key", "deadline:%").order("id"), "read the alerts");

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = ok(
    await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Deadlines ${stamp}`, pack_key: "funding", timezone: "America/Chicago" }).select("id").single(),
    "make a funding client",
  ).id;
  first = await fx.member("owner");
  second = await fx.member("owner");
});

afterAll(async () => {
  await fx?.cleanup();
});

test("the database holds exactly the deadlines of state-rules.json", async () => {
  const stored = superuserQuery(
    "select state, state_name, kind, what, due_on::text as due_on, every_year, if_registered, applies_to, source_url from private.state_deadlines order by state",
  );
  const expected = STATE_DEADLINES.map((d) => ({ ...d, state_name: stateName(d.state) })).sort((a, b) => a.state.localeCompare(b.state));
  expect(stored).toEqual(expected);
});

test("alerts at 60, 30 and 7 days with a fixed clock, one task, and none once marked done", async () => {
  const TEXAS = "Texas: register your business with the state by Dec 31, 2026";
  expect(run("2026-10-31")).toBe(0); // 61 days before
  expect(run("2026-11-01")).toBe(2); // 60 days: each owner
  expect(run("2026-11-01")).toBe(0); // the next hourly run
  expect(run("2026-11-20")).toBe(0); // between marks
  expect(run("2026-12-01")).toBe(2); // 30 days
  expect(run("2026-12-24")).toBe(2); // 7 days
  expect(run("2026-12-27")).toBe(0);
  for (const owner of [first, second])
    expect(await alerts(owner)).toEqual(
      ["60 days left.", "30 days left.", "7 days left."].map((left) => ({ text: `${TEXAS}. ${left}`, link: `/clients/${clientId}/funding` })),
    );
  const tasks = ok(await admin.from("tasks").select("title, assignee_user_id").eq("client_id", clientId).like("engine_key", "deadline:%"), "read the tasks");
  expect(tasks).toEqual([{ title: TEXAS, assignee_user_id: first.id }]);

  // the second owner records the registration (what "Mark as done" writes): the line goes, and so do the alerts
  ok(await second.client.from("registrations").insert({ client_id: clientId, state: "TX", kind: "sales_based_broker", status: "active" }).select("id"), "mark it done");
  const lines = ok(await first.client.rpc("state_deadlines_due", { p_client_id: clientId, p_today: "2026-12-30" }), "read the lines");
  expect(lines.map((l) => l.state)).toEqual(["CA"]);
  expect(run("2026-12-30")).toBe(0);
  const done = ok(await admin.from("registrations").select("updated_by").eq("client_id", clientId).eq("state", "TX").single(), "read the record");
  expect(done.updated_by).toBe(second.id);
});
