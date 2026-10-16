// State deadlines (engine Task 90) against the local Supabase: the database's deadlines are the ones in state-rules.json, and with a fixed
// clock the job alerts each owner 60, 30 and 7 days before Texas's registration date, once per mark, makes one task for the first owner,
// and stops once an owner records the registration. Task 92-9 fix round 1 (M-1): a skip or a mark made while the hourly job runs waits for
// the job's lock and then closes the task the job made. Fix round 2 (R-1 to R-3): a job that waits for a skip's lock makes nothing for the
// skipped line, two marks at once make one, and the job locks a client only when its line acts this hour.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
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

// One statement that does `work`, then holds its transaction open for 3 seconds. Run as the superuser through the CLI, in the background.
const heldOpen = (work: string, marker: string) =>
  promisify(execFile)(process.execPath, [
    "node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json",
    `do $$ begin ${work}; perform pg_sleep(3); end $$ /* ${marker} */`,
  ]);

// The hourly job for one client and day, held open as a job that still has other clients to work through: it makes the task first.
const slowJob = (client: number, today: string, marker: string) =>
  heldOpen(`perform private.state_deadline_alerts('${today}', ${Number(client)})`, marker);

// The client's deadline lock, as state_deadline_skip and state_deadline_done take it.
const lockOf = (client: number) => `perform pg_advisory_xact_lock(hashtextextended('state_deadlines:' || ${Number(client)}, 0))`;

const runJob = (client: number, today: string) =>
  (superuserQuery(`select private.state_deadline_alerts('${today}', ${Number(client)}) as n`)[0] as { n: number }).n;

// Waits until the held-open statement is asleep inside its transaction (its work done, not committed).
async function jobAsleep(marker: string) {
  for (let i = 0; i < 100; i++) {
    const [row] = superuserQuery(`select count(*)::int as n from pg_stat_activity where wait_event = 'PgSleep' and query like '%${marker}%' and query not like '%pg_stat_activity%'`) as { n: number }[];
    if (row!.n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the job never started");
}

const asleep = (marker: string) =>
  (superuserQuery(`select count(*)::int as n from pg_stat_activity where wait_event = 'PgSleep' and query like '%${marker}%' and query not like '%pg_stat_activity%'`)[0] as { n: number }).n > 0;

const openTasks = (client: number, prefix: string) =>
  superuserQuery(`select engine_key from public.tasks where client_id = ${Number(client)} and engine_key like '${prefix}%' and done_at is null`);

test("a skip or a mark made while the hourly job runs closes the task the job made (fix round 1, M-1)", async () => {
  const racing = ok(
    await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Deadlines race ${stamp}`, pack_key: "funding", timezone: "America/Chicago" }).select("id").single(),
    "make a funding client",
  ).id;

  // Texas, 60 days out: the job makes its task; the owner says Texas does not apply while the job is still open
  let job = slowJob(racing, "2026-11-01", `race-skip-${stamp}`);
  await jobAsleep(`race-skip-${stamp}`);
  const skipped = ok(await first.client.rpc("state_deadline_skip", { p_client_id: racing, p_state: "TX", p_kind: "sales_based_broker", p_skip: true }), "skip Texas");
  await job;
  expect(skipped).toBe(true);
  expect(openTasks(racing, "deadline:TX:")).toEqual([]);

  // California, 60 days out: the same with Mark as done
  job = slowJob(racing, "2027-01-14", `race-done-${stamp}`);
  await jobAsleep(`race-done-${stamp}`);
  const done = ok(await first.client.rpc("state_deadline_done", { p_client_id: racing, p_state: "CA", p_kind: "annual_report" }), "mark California done");
  await job;
  expect(done).toBe(true);
  expect(openTasks(racing, "deadline:CA:")).toEqual([]);
});

test("a job that waits for a skip's lock makes nothing for the skipped line; one with nothing to send takes no lock (fix round 2, R-1, R-3)", async () => {
  const client = ok(
    await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Deadlines lock ${stamp}`, pack_key: "funding", timezone: "America/Chicago" }).select("id").single(),
    "make a funding client",
  ).id;

  // R-3: Texas, 60 days out, alerted once; the same hour again has nothing to send, so the job does not wait for a held lock
  expect(runJob(client, "2026-11-01")).toBe(2);
  let holder = heldOpen(lockOf(client), `lock-idle-${stamp}`);
  await jobAsleep(`lock-idle-${stamp}`);
  expect(runJob(client, "2026-11-01")).toBe(0);
  expect(asleep(`lock-idle-${stamp}`)).toBe(true); // the job came back while the lock was still held
  await holder;

  // R-1: California, 60 days out. A session holds the client's lock and records that California does not apply; the job, started after
  // the lock was taken (its list still shows the line), waits, reads the line again and makes no task and no alert for it
  holder = heldOpen(`${lockOf(client)}; insert into private.state_deadline_skips (client_id, state, kind) values (${Number(client)}, 'CA', 'annual_report')`, `lock-skip-${stamp}`);
  await jobAsleep(`lock-skip-${stamp}`);
  expect(runJob(client, "2027-01-14")).toBe(0);
  await holder;
  expect(superuserQuery(`select engine_key from public.tasks where client_id = ${Number(client)} and engine_key like 'deadline:CA:%'`)).toEqual([]);
  expect(superuserQuery(`select engine_key from public.notifications where client_id = ${Number(client)} and engine_key like 'deadline:CA:%'`)).toEqual([]);
});

test("two owners marking the same deadline at once: the second finds it done, and one audit row is written (fix round 2, R-2)", async () => {
  const client = ok(
    await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Deadlines twice ${stamp}`, pack_key: "funding", timezone: "America/Chicago" }).select("id").single(),
    "make a funding client",
  ).id;
  // the first owner's mark, in a transaction held open (the superuser with the first owner's session)
  const claims = JSON.stringify({ sub: first.id, aal: "aal2", role: "authenticated" });
  const holder = heldOpen(
    `perform set_config('request.jwt.claims', '${claims}', true); perform public.state_deadline_done(${Number(client)}, 'TX', 'sales_based_broker')`,
    `mark-twice-${stamp}`,
  );
  await jobAsleep(`mark-twice-${stamp}`);
  const again = ok(await second.client.rpc("state_deadline_done", { p_client_id: client, p_state: "TX", p_kind: "sales_based_broker" }), "mark Texas done again");
  await holder;
  expect(again).toBe(false);
  expect(superuserQuery(
    `select action, actor_user_id::text as actor from public.audit_log where client_id = ${Number(client)} and action = 'deadline.marked_done'`,
  )).toEqual([{ action: "deadline.marked_done", actor: first.id }]);
});
