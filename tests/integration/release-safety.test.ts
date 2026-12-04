// Release safety (engine Task 89, EN178) against the local Supabase: an injected pg_cron failure raises one team alert for the agency's
// owner (deduped while it stays open, resolved when the job succeeds), a provider's webhook failures in a row become a health problem, and
// a browser's error report is stored without personal data (and refused from another site).
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { POST as reportError } from "@/app/api/errors/route";
import { onRequestError } from "@/instrumentation";
import { POST as platformRoute } from "@/app/api/hooks/stripe/platform/[hookKey]/route";
import { POST as twilioInbound } from "@/app/api/hooks/twilio/inbound/route";
import { POST as twilioStatus } from "@/app/api/hooks/twilio/status/route";
import { POST as twilioVoice } from "@/app/api/hooks/twilio/voice/[step]/route";
import { noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, webhookFailures } from "./db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const browserName = `ItError${stamp}`; // QF-3 SL7: a browser report keeps a real page's route, so this run's own is found by its name
// Task 92 (C06): Stripe's addresses carry STRIPE_WEBHOOK_PATH_KEY
const PATH_KEY = `release-safety-path-key-${stamp}`;
const stripePlatform = (request: Request) => platformRoute(request, { params: Promise.resolve({ hookKey: PATH_KEY }) });
const JOB = `it-health-${stamp}`;
let fx: Fixture;
let owner: Member;
let secondOwner: Member;
let alertClient: number;
let ownerBefore: number | null | undefined; // Task R6f-3 (P1): Health is the platform's own agency's, so this agency is made it

const healthCheck = () => superuserQuery("select private.health_check() as open");
const jobRun = (status: "failed" | "succeeded") =>
  superuserExec(`insert into cron.job_run_details (jobid, runid, job_pid, database, username, command, status, return_message, start_time, end_time)
    select j.jobid, 900000000000 + (select count(*) from cron.job_run_details), 1, 'postgres', 'postgres', j.command, '${status}', 'test', now(), now()
    from cron.job j where j.jobname = '${JOB}'`);
const healthAlerts = async (member: Member = owner) =>
  ok(await member.client.from("notifications").select("text, repeats, link").eq("client_id", alertClient).like("engine_key", "health:%"), "read the alerts").filter((a) =>
    a.text.includes(JOB),
  );

beforeAll(async () => {
  fx = await Fixture.create(admin);
  alertClient = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Alerts ${stamp}`, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  owner = await fx.member("owner");
  secondOwner = await fx.member("owner"); // review I1: every owner gets the alert
  ok(await admin.from("agencies").update({ alert_client_id: alertClient }).eq("id", fx.agencyId).select("id"), "choose the alert client");
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  // a schedule the check cannot read (1 January): checked for failures only, never late
  superuserExec(`select cron.schedule('${JOB}', '0 0 1 1 *', 'select 1')`);
});

afterAll(async () => {
  superuserExec(`delete from cron.job_run_details where jobid = (select jobid from cron.job where jobname = '${JOB}')`);
  superuserExec(`select cron.unschedule('${JOB}')`);
  superuserExec(`delete from public.health_problems where key in ('cron_failed:${JOB}')`);
  superuserExec(`delete from public.app_errors where route like '/it-${stamp}%' or name = '${browserName}'`);
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
});

test("an injected cron failure raises one alert, kept open without a second alert, resolved when the job succeeds", async () => {
  jobRun("failed");
  healthCheck();
  healthCheck(); // the next check (15 minutes later in production) finds it again
  expect(await healthAlerts()).toEqual([
    { text: `Health problem: The scheduled job ${JOB} failed the last time it ran. Open Alerts, System health, for what to do.`, repeats: 1, link: null },
  ]);
  expect(await healthAlerts(secondOwner)).toHaveLength(1); // review I1
  // the owner reads it on Agency HQ, with what to do
  const open = ok(await owner.client.from("health_problems").select("words, todo, resolved_at").eq("key", `cron_failed:${JOB}`), "read the problem");
  expect(open).toHaveLength(1);
  expect(open[0]!.todo).toMatch(/^Read its error in Supabase/);
  expect(open[0]!.resolved_at).toBeNull();

  jobRun("succeeded");
  healthCheck();
  const after = ok(await admin.from("health_problems").select("resolved_at").eq("key", `cron_failed:${JOB}`), "read the problem again");
  expect(after).toHaveLength(1);
  expect(after[0]!.resolved_at).not.toBeNull();
  expect(await healthAlerts()).toHaveLength(1);
});

test("Stripe: anonymous posts raise nothing; five real refusals raise one problem with Stripe's own what-to-do, one alert per owner", async () => {
  const key = "webhook_failing:stripe.platform";
  superuserExec("delete from private.webhook_health where provider = 'stripe'");
  superuserExec(`delete from public.health_problems where key = '${key}'`);
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", `whsec_${stamp}`);
  vi.stubEnv("STRIPE_SECRET_KEY", "rk_test_release_safety");
  vi.stubEnv("STRIPE_WEBHOOK_PATH_KEY", PATH_KEY);
  try {
    const post = (headers: Record<string, string>) =>
      stripePlatform(new Request(`http://localhost:3200/api/hooks/stripe/platform/${PATH_KEY}`, { method: "POST", headers, body: JSON.stringify({ id: "evt_x" }) }));
    for (let i = 0; i < 5; i++) expect((await post({})).status).toBe(400); // unsigned: anyone can send it
    expect(await webhookFailures("stripe", "platform")).toBe(0);
    for (let i = 0; i < 5; i++) expect((await post({ "stripe-signature": `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}` })).status).toBe(400);
    expect(await webhookFailures("stripe", "platform", 5)).toBe(5);
    healthCheck();
    const problem = ok(await owner.client.from("health_problems").select("words, todo").eq("key", key).is("resolved_at", null), "read the problem");
    expect(problem).toEqual([{ words: "Stripe webhooks for the platform's own account failed their signature check 5 times in a row.", todo: expect.stringMatching(/STRIPE_WEBHOOK_SECRET.*did not come from Stripe/) }]);
    for (const member of [owner, secondOwner]) {
      const alerts = ok(await member.client.from("notifications").select("text").eq("client_id", alertClient).like("text", "%Stripe webhooks%"), "read the alerts");
      expect(alerts).toHaveLength(1);
    }
  } finally {
    vi.unstubAllEnvs();
    superuserExec("delete from private.webhook_health where provider = 'stripe'");
    superuserExec(`delete from public.health_problems where key = '${key}'`);
  }
});

test("a delivery that fails inside the app counts under the provider's app account; 503 not set up does not; a 2xx answer clears it", async () => {
  superuserExec("delete from private.webhook_health where provider = 'resend' and account = 'app'");
  await watched("resend", async () => new Response(null, { status: 503 }))();
  expect(await webhookFailures("resend", "app")).toBe(0);
  await watched("resend", async () => new Response(null, { status: 500 }))();
  await expect(watched("resend", async () => Promise.reject(new Error("boom")))()).rejects.toThrow("boom");
  expect(await webhookFailures("resend", "app", 2)).toBe(2);
  noteWebhook("resend", "424242", false); // an account's accepted signature comes before processing: it leaves the app streak alone
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await webhookFailures("resend", "app")).toBe(2);
  await watched("resend", async () => new Response(null, { status: 200 }))(); // a delivery the app answered 2xx
  expect(await webhookFailures("resend", "app", 0)).toBe(0);
});

test("Twilio: junk posts the routes answer 200 leave the \"failed inside the app\" streak alone (re-review 2 R2-1)", async () => {
  superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  superuserExec("insert into private.webhook_health (provider, account, failures_in_row) values ('twilio', 'app', 3)");
  try {
    const form = (body: string) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
    // no Messaging Service, a status callback for no message of ours, the voice fallback: each answered 200, none handled anything
    expect((await twilioInbound(new Request("http://localhost:3200/api/hooks/twilio/inbound", form("Body=hi")))).status).toBe(200);
    expect((await twilioStatus(new Request("http://localhost:3200/api/hooks/twilio/status?m=x", form("MessageStatus=sent")))).status).toBe(200);
    const fallback = await twilioVoice(new Request("http://localhost:3200/api/hooks/twilio/voice/fallback", form("CallSid=x")), { params: Promise.resolve({ step: "fallback" }) });
    expect(fallback.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await webhookFailures("twilio", "app")).toBe(3);
  } finally {
    superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  }
});

test("a real route: five Stripe deliveries with a valid signature that fail while being processed raise \"failed inside the app\" (re-review I2-a)", async () => {
  const key = "webhook_failing:stripe.app";
  const secret = `whsec_${stamp}`;
  superuserExec("delete from private.webhook_health where provider = 'stripe'");
  superuserExec(`delete from public.health_problems where key = '${key}'`);
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
  vi.stubEnv("STRIPE_SECRET_KEY", "rk_test_release_safety");
  vi.stubEnv("STRIPE_WEBHOOK_PATH_KEY", PATH_KEY);
  const signer = new Stripe("sk_test_signer");
  try {
    for (let i = 0; i < 5; i++) {
      // invoice.paid makes the route fetch the invoice from Stripe, which this run cannot reach (STRIPE_BASE_URL is a closed port): a 500
      const payload = JSON.stringify({ id: `evt_${stamp}${i}`, object: "event", type: "invoice.paid", data: { object: { id: `in_${stamp}${i}`, object: "invoice" } } });
      const header = signer.webhooks.generateTestHeaderString({ payload, secret });
      const answer = await stripePlatform(new Request(`http://localhost:3200/api/hooks/stripe/platform/${PATH_KEY}`, { method: "POST", headers: { "stripe-signature": header }, body: payload }));
      expect(answer.status).toBe(500);
    }
    expect(await webhookFailures("stripe", "app", 5)).toBe(5);
    expect(await webhookFailures("stripe", "platform")).toBe(0); // the signatures were good
    healthCheck();
    const problem = ok(await owner.client.from("health_problems").select("words, todo").eq("key", key).is("resolved_at", null), "read the problem");
    expect(problem).toEqual([{ words: "Stripe webhooks failed inside the app 5 times in a row.", todo: expect.stringMatching(/^Read Errors below/) }]);
  } finally {
    vi.unstubAllEnvs();
    superuserExec("delete from private.webhook_health where provider = 'stripe'");
    superuserExec(`delete from public.health_problems where key = '${key}'`);
  }
});

test("a browser's error report is stored without personal data, and refused from another site", async () => {
  const post = (origin: string | null, body: unknown) =>
    reportError(
      new Request("http://localhost:3200/api/errors", {
        method: "POST",
        headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
        body: JSON.stringify(body),
      }),
    );
  const token = "B".repeat(43);
  const body = {
    route: "/clients/123/contacts?email=ann@example.test", // QF-3 SL7: one of the app's pages, or it is dropped
    name: browserName,
    message: "Cannot read ann@example.test",
    stack: `TypeError: Cannot read ann@example.test\n    at f (http://localhost:3200/d/${token}:1:2)\n    at ann@example.test`,
  };
  expect((await post("http://evil.example.test", body)).status).toBe(403);
  expect((await post(null, body)).status).toBe(403);
  expect(ok(await admin.from("app_errors").select("id").eq("name", browserName), "read the errors")).toEqual([]);

  expect((await post("http://localhost:3200", body)).status).toBe(204);
  expect((await post("http://localhost:3200", body)).status).toBe(204);
  const stored = ok(await admin.from("app_errors").select("source, kind, route, name, code, stack, count").eq("name", browserName), "read the error");
  expect(stored).toEqual([{ source: "browser", kind: "browser", route: "/clients/[id]/contacts", name: browserName, code: null, stack: "at f (/d/[token]:1:2)", count: 2 }]);
  // QF-3 SL7: a route that is none of the app's pages is dropped before the database
  expect((await post("http://localhost:3200", { ...body, route: `/it-${stamp}/123` })).status).toBe(204);
  expect(ok(await admin.from("app_errors").select("id").like("route", `/it-${stamp}%`), "read the errors")).toEqual([]);
  expect((await post("http://localhost:3200", "not a report")).status).toBe(204);
});

test("a server error (onRequestError) is stored with the route pattern, the code and frames only: never the request or the message", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  try {
    const error = Object.assign(new TypeError("duplicate key (email)=(ann@example.test)"), { code: "23505", digest: "4242" });
    error.stack = "TypeError: duplicate key (email)=(ann@example.test)\n    at load (/var/task/.next/server/app/page.js:1:2)";
    const request = { path: `/it-${stamp}/9?email=ann@example.test`, method: "GET", headers: { cookie: "sb-access-token=secret" } };
    await onRequestError(error, request, { routerKind: "App Router", routePath: `/it-${stamp}/[clientId]`, routeType: "render", renderSource: "react-server-components", revalidateReason: undefined });
    const stored = ok(await admin.from("app_errors").select("source, kind, route, name, code, digest, stack").eq("route", `/it-${stamp}/[clientId]`), "read the error");
    expect(stored).toEqual([{ source: "server", kind: "render", route: `/it-${stamp}/[clientId]`, name: "TypeError", code: "23505", digest: "4242", stack: "at load (/var/task/.next/server/app/page.js:1:2)" }]);
  } finally {
    vi.unstubAllEnvs();
  }
});
