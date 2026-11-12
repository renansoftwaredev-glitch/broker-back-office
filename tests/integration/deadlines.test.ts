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

// Task F1-2j (ruling EN757, C481; Renan: remove the state deadline cards): the hourly job is unscheduled, so nothing alerts or makes a task
// by itself any more. The function and the deadlines' tables and rows stay (the tests below run it by hand, as the job did).
test("C481: the hourly state-deadlines job is no longer scheduled; the deadlines are kept", () => {
  expect(superuserQuery("select count(*)::int as n from cron.job where jobname = 'state-deadlines' or command like '%state_deadline_alerts%'")).toEqual([{ n: 0 }]);
  expect(superuserQuery("select count(*)::int as n from private.state_deadlines")).toEqual([{ n: STATE_DEADLINES.length }]);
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

// ---------------------------------------------------------------- races with the hourly job (Task 92-9 fix rounds 1 to 3)
//
// Each race holds one statement open in its own session (the superuser, through the CLI, in the background) for a few seconds after its
// work, then commits. Every CLI call takes about 2.5 s here, so the holds are long, and each test proves the race really ran (fix round 3,
// Q-1): the other side starts while the holder is still asleep (its transaction began before the holder's could end, or a call it makes
// waits for the holder's lock), and where nothing should wait, the holder is still asleep after the other side came back. A member's call
// that waits for a holder is cut off by authenticated's 8 s statement timeout, so a hold a member waits for is 6 s (the call starts within
// about 3 s of the sleep, after one CLI poll); a hold only the superuser's job waits for, or nobody, is 15 s (two CLI calls fit in it).
const MEMBER_WAITS_S = 6;
const JOB_WAITS_S = 15;
const RACE_TIMEOUT = 120_000;

const heldOpen = (work: string, marker: string, seconds: number) =>
  promisify(execFile)(process.execPath, [
    "node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json",
    `do $$ begin ${work}; perform pg_sleep(${seconds}); end $$ /* ${marker} */`,
  ]);

// The hourly job for one client and day, held open as a job that still has other clients to work through: it makes the task first.
const slowJob = (client: number, today: string, marker: string) =>
  heldOpen(`perform private.state_deadline_alerts('${today}', ${Number(client)})`, marker, MEMBER_WAITS_S);

// The client's deadline lock, as state_deadline_skip and state_deadline_done take it.
const lockOf = (client: number) => `perform pg_advisory_xact_lock(hashtextextended('state_deadlines:' || ${Number(client)}, 0))`;

// The job for one client and day, and when its transaction began (the database's clock, epoch ms).
const runJob = (client: number, today: string) =>
  superuserQuery(
    `select private.state_deadline_alerts('${today}', ${Number(client)}) as n, (extract(epoch from now()) * 1000)::float8 as began`,
  )[0] as { n: number; began: number };

// The held-open session while it sleeps: when its sleep ends at the earliest (its transaction's start plus the hold, the database's clock,
// epoch ms), or null when it is not asleep (not started yet, or done).
function holder(marker: string, seconds: number): { heldUntil: number } | null {
  const [row] = superuserQuery(
    `select (extract(epoch from xact_start) * 1000)::float8 + ${seconds * 1000} as held_until from pg_stat_activity
     where wait_event = 'PgSleep' and query like '%${marker}%' and query not like '%pg_stat_activity%'`,
  ) as { held_until: number }[];
  return row ? { heldUntil: row.held_until } : null;
}

// Waits until the held-open session is asleep (its work done, not committed) and returns it: checked right before the other side acts.
async function asleepNow(marker: string, seconds: number): Promise<{ heldUntil: number }> {
  for (let i = 0; i < 60; i++) {
    const found = holder(marker, seconds);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the held-open session never started");
}

// A call that has to wait for the holder's lock: it takes at least a second (an uncontended call returns in a few hundred ms).
async function timed<T>(call: () => PromiseLike<T>): Promise<{ result: T; ms: number }> {
  const start = performance.now();
  const result = await call();
  return { result, ms: performance.now() - start };
}

const openTasks = (client: number, prefix: string) =>
  superuserQuery(`select engine_key from public.tasks where client_id = ${Number(client)} and engine_key like '${prefix}%' and done_at is null`);

const newFundingClient = async (name: string) =>
  ok(
    await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${stamp}`, pack_key: "funding", timezone: "America/Chicago" }).select("id").single(),
    "make a funding client",
  ).id;

test("a skip or a mark made while the hourly job runs closes the task the job made (fix round 1, M-1)", { timeout: RACE_TIMEOUT }, async () => {
  const racing = await newFundingClient("Deadlines race");

  // Texas, 60 days out: the job makes its task; the owner says Texas does not apply while the job is still open
  let job = slowJob(racing, "2026-11-01", `race-skip-${stamp}`);
  await asleepNow(`race-skip-${stamp}`, MEMBER_WAITS_S);
  const skipped = await timed(() => first.client.rpc("state_deadline_skip", { p_client_id: racing, p_state: "TX", p_kind: "sales_based_broker", p_skip: true }));
  await job;
  expect(ok(skipped.result, "skip Texas")).toBe(true);
  expect(skipped.ms, "the skip waited for the job's lock (the race ran)").toBeGreaterThan(1000);
  expect(openTasks(racing, "deadline:TX:")).toEqual([]);

  // California, 60 days out: the same with Mark as done
  job = slowJob(racing, "2027-01-14", `race-done-${stamp}`);
  await asleepNow(`race-done-${stamp}`, MEMBER_WAITS_S);
  const done = await timed(() => first.client.rpc("state_deadline_done", { p_client_id: racing, p_state: "CA", p_kind: "annual_report" }));
  await job;
  expect(ok(done.result, "mark California done")).toBe(true);
  expect(done.ms, "the mark waited for the job's lock (the race ran)").toBeGreaterThan(1000);
  expect(openTasks(racing, "deadline:CA:")).toEqual([]);
});

test("a job that waits for a skip's lock makes nothing for the skipped line; one with nothing to send takes no lock (fix rounds 2 and 3, R-1, R-3)", { timeout: RACE_TIMEOUT }, async () => {
  const client = await newFundingClient("Deadlines lock");

  // R-3: Texas, 60 days out, alerted once; the same hour again has nothing to send, so the job does not wait for a held lock: it comes back
  // while the holder is still asleep
  expect(runJob(client, "2026-11-01").n).toBe(2);
  let lock = heldOpen(lockOf(client), `lock-idle-${stamp}`, JOB_WAITS_S);
  await asleepNow(`lock-idle-${stamp}`, JOB_WAITS_S);
  expect(runJob(client, "2026-11-01").n).toBe(0);
  expect(holder(`lock-idle-${stamp}`, JOB_WAITS_S), "the job came back while the lock was still held").not.toBeNull();
  await lock;

  // R-1: California, 60 days out. A session holds the client's lock and records that California does not apply; the job begins while that
  // is not committed (its list still shows the line), waits for the lock, reads the line again and makes no task and no alert for it
  lock = heldOpen(`${lockOf(client)}; insert into private.state_deadline_skips (client_id, state, kind) values (${Number(client)}, 'CA', 'annual_report')`, `lock-skip-${stamp}`, JOB_WAITS_S);
  const { heldUntil } = await asleepNow(`lock-skip-${stamp}`, JOB_WAITS_S);
  const job = runJob(client, "2027-01-14");
  await lock;
  expect(job.began, "the job began before the skip could commit (the race ran)").toBeLessThan(heldUntil);
  expect(job.n).toBe(0);
  expect(superuserQuery(`select engine_key from public.tasks where client_id = ${Number(client)} and engine_key like 'deadline:CA:%'`)).toEqual([]);
  expect(superuserQuery(`select engine_key from public.notifications where client_id = ${Number(client)} and engine_key like 'deadline:CA:%'`)).toEqual([]);
});

// QF-3 SA2: a member's token carries the live session their real sign-in made (the newest one not past its time-box)
const liveSession = (user: string) =>
  `(select s.id from auth.sessions s where s.user_id = '${user}' and (s.not_after is null or s.not_after > now()) order by s.created_at desc limit 1)`;
test("two owners marking the same deadline at once: the second finds it done, and one audit row is written (fix rounds 2 and 3, R-2)", { timeout: RACE_TIMEOUT }, async () => {
  const client = await newFundingClient("Deadlines twice");
  // the first owner's mark, in a transaction held open (the superuser with the first owner's session: QF-3 SA2, their live session id)
  const claims = `json_build_object('sub', '${first.id}', 'session_id', ${liveSession(first.id)}, 'aal', 'aal2', 'role', 'authenticated')::text`;
  const mark = heldOpen(
    `perform set_config('request.jwt.claims', ${claims}, true); perform public.state_deadline_done(${Number(client)}, 'TX', 'sales_based_broker')`,
    `mark-twice-${stamp}`,
    MEMBER_WAITS_S,
  );
  await asleepNow(`mark-twice-${stamp}`, MEMBER_WAITS_S);
  const again = await timed(() => second.client.rpc("state_deadline_done", { p_client_id: client, p_state: "TX", p_kind: "sales_based_broker" }));
  await mark;
  expect(again.ms, "the second mark waited for the first one's lock (the race ran)").toBeGreaterThan(1000);
  expect(ok(again.result, "mark Texas done again")).toBe(false);
  expect(superuserQuery(
    `select action, actor_user_id::text as actor from public.audit_log where client_id = ${Number(client)} and action = 'deadline.marked_done'`,
  )).toEqual([{ action: "deadline.marked_done", actor: first.id }]);
});
