// Webhooks out (Task 12) end to end against the local Supabase: a workflow's "Send a webhook" step reads the endpoint and its Vault secret
// for the run's client, posts only the chosen values, signed (Standard Webhooks) with the step key as webhook-id, and records the
// delivery's time and status on the endpoint. Posts go to a fake (deps.post) except in the SSRF test, which runs the real guard against an
// address it refuses before any lookup or socket. Nothing here reaches the network.
import dns from "node:dns";
import { EventEmitter } from "node:events";
import https from "node:https";
import { Readable } from "node:stream";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import { createSafePost, type SafePost } from "@/lib/automation/net";
import { verifyStandardWebhook } from "@/lib/automation/webhooks";
import { WEBHOOK_FIELDS, type WebhookField } from "@/lib/connectors/webhooks/spec";
import type { Json, TablesInsert } from "@/lib/database.types";
import { asOwnAgency, Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;

const HOOK = "n_hook0001";
const DOC_TOKEN = "A".repeat(43);

type Posted = { url: string; body: string; headers: Record<string, string> };
// A post that records what it was given and answers `answer` (a status, or an error to throw).
function fakePost(answer: number | Error | (() => number | Error) = 200) {
  const posted: Posted[] = [];
  const post: SafePost = async (url, body, headers) => {
    posted.push({ url, body, headers });
    const now = typeof answer === "function" ? answer() : answer;
    if (now instanceof Error) throw now;
    return { status: now, retryAfterMs: null };
  };
  return { post, posted };
}

const log = () => ({ error: vi.fn() });

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, ...values }).select("id").single(), "make a client");
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", ...values }).select("id").single(), "make a contact").id;
}
// An outbound endpoint made by the client's owner (webhook_endpoint_create): its secret goes to Vault and comes back this once. It allows
// every value unless `allowed` says otherwise (EN57: the owner's allow-list).
async function endpoint(clientId: number, url = "https://hooks.example.test/catch/1?team=a", allowed: readonly WebhookField[] = WEBHOOK_FIELDS): Promise<{ id: number; secret: string; url: string }> {
  const [made] = ok(
    await owner.client.rpc("webhook_endpoint_create", { p_client_id: clientId, p_direction: "out", p_name: "Zapier", p_url: url, p_field_list: [...allowed] }),
    "make an endpoint",
  );
  return { id: made!.id, secret: made!.secret, url };
}
const endpointRow = async (id: number) => ok(await admin.from("webhook_endpoints").select("last_status, last_delivery_at, url, name, updated_at").eq("id", id).single(), "read the endpoint");

const hook = (endpointId: number, fields: WebhookField[], extra: Partial<Extract<WorkflowNode, { type: "action" }>> = {}): WorkflowNode => ({
  id: HOOK,
  type: "action",
  kind: "webhook.send",
  params: { endpoint_id: endpointId, fields },
  ...extra,
});
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
const pause = (id: string, minutes: number): WorkflowNode => ({ id, type: "wait", wait: { kind: "duration", minutes }, max_days: 90 });
function flow(nodes: WorkflowNode[], subject: "contact" | "opportunity" = "contact", trigger = { id: "t_created1", kind: "contact.created", params: {} }): WorkflowDefinition {
  return { schema: 1, triggers: [trigger], settings: { subject, reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false }, goals: [], nodes };
}

async function runOf(workflowId: number) {
  return ok(await admin.from("enrollments").select("*").eq("workflow_id", workflowId).single(), "read a run");
}
async function stepRuns(runId: number) {
  return ok(await admin.from("step_runs").select("id, node_id, visit_no, status, error_code").eq("enrollment_id", runId).order("id"), "read the steps");
}
async function history(runId: number) {
  return ok(await admin.from("enrollment_events").select("kind, reason_code, detail").eq("enrollment_id", runId).order("id"), "read the history");
}
async function makeDue(runId: number) {
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", runId).select("id"), "make a run due");
}
// No log line holds a secret, an address, a URL's query or a contact value: codes and ids only.
function expectCodesOnly(logger: { error: ReturnType<typeof vi.fn> }, secrets: string[]) {
  const text = JSON.stringify(logger.error.mock.calls);
  for (const secret of secrets) expect(text).not.toContain(secret);
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  // Events left by earlier runs or the demo seed would fill the first ticks' matching: match them now, once.
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fx.resetClients();
});

afterAll(async () => {
  await fx?.cleanup();
});

test("an outbound webhook step posts only the chosen fields, signed, with the step key as webhook-id", async () => {
  const c = await client("Hand-off");
  const target = await endpoint(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name", "contact.email", "contact.tags", "contact.source", "opportunity.name", "invoice.number"]), tag("n_tag00001", "handed_off")]));
  await contact(c.id, {
    first_name: "Ana",
    last_name: "Lima",
    email: "ana.lima@example.com",
    phone: "+12125550123",
    tags: ["vip", "card 4111 1111 1111 1111"],
    source: `https://app.example.test/d/${DOC_TOKEN}`,
  });
  const { post, posted } = fakePost(200);
  const logger = log();
  const now = Date.now();
  await tick({ post, log: logger, now: () => now });

  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect(posted).toHaveLength(1);
  const [sent] = posted;
  expect(sent!.url).toBe(target.url);
  const steps = await stepRuns(run.id);
  const step = steps.find((s) => s.node_id === HOOK)!;
  expect(step.status).toBe("done");
  expect(sent!.headers["webhook-id"]).toBe(`${run.id}:${HOOK}:${step.visit_no}`);
  expect(sent!.headers["content-type"]).toBe("application/json");
  expect(sent!.headers["webhook-timestamp"]).toBe(String(Math.floor(now / 1000)));
  // the receiver can check it with the endpoint's secret
  expect(verifyStandardWebhook(target.secret, new Headers(sent!.headers), sent!.body, Math.floor(now / 1000))).toEqual({ ok: true, id: sent!.headers["webhook-id"] });
  expect(verifyStandardWebhook(`whsec_${Buffer.alloc(32).toString("base64")}`, new Headers(sent!.headers), sent!.body, Math.floor(now / 1000)).ok).toBe(false);

  const body = JSON.parse(sent!.body) as { type: string; timestamp: string; data: Record<string, Record<string, Json>> };
  expect(body).toEqual({
    type: "trifecta.workflow.step",
    timestamp: new Date(now).toISOString(),
    data: {
      // only what was ticked: no last name, phone or anything else; values pass the redaction (cards masked, /d/ links replaced)
      contact: { first_name: "Ana", email: "ana.lima@example.com", tags: ["vip", "card [removed]"], source: "[document link]" },
      opportunity: { name: null }, // a contact's run has no deal
      invoice: { number: null }, // invoices arrive with Task 24
    },
  });
  expect(sent!.body).not.toMatch(/Lima|5550123|4111|\/d\//);
  expect(Object.keys(sent!.headers).sort()).toEqual(["content-type", "webhook-id", "webhook-signature", "webhook-timestamp"]);

  // the run goes on, and its vars and history hold no secret, address or value
  expect(ok(await admin.from("contacts").select("tags").eq("client_id", c.id).single(), "read the contact").tags).toContain("handed_off");
  const kept = JSON.stringify([run.vars, await history(run.id), await stepRuns(run.id)]);
  for (const value of [target.secret.slice(6), "hooks.example", "ana.lima"]) expect(kept).not.toContain(value);
  const row = await endpointRow(target.id);
  expect(row.last_status).toBe(200);
  expect(Date.parse(row.last_delivery_at!)).toBeGreaterThan(Date.now() - 60_000);
  expectCodesOnly(logger, [target.secret, "team=a", "ana.lima"]);
});

test("a deal's run sends the deal's name, value and stage", async () => {
  const c = await client("Deals");
  const target = await endpoint(c.id);
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "sales", name: "Sales", position: 0 }).select("id").single(), "make a pipeline");
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c.id, pipeline_id: pipeline.id, key: "quoted", name: "Quoted", kind: "open", position: 0 }).select("id").single(), "make a stage");
  await publishWorkflow(
    fx,
    c,
    flow([hook(target.id, ["opportunity.name", "opportunity.value_cents", "opportunity.stage_key", "contact.first_name"])], "opportunity", {
      id: "t_entered1",
      kind: "opportunity.stage_entered",
      params: { pipeline_key: "sales" },
    }),
  );
  const contactId = await contact(c.id, { first_name: "Bea" });
  ok(await admin.from("opportunities").insert({ client_id: c.id, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contactId, name: "Kitchen remodel", value_cents: 1_250_000 }).select("id"), "make a deal");
  const { post, posted } = fakePost(202);
  await tick({ post });
  expect(posted).toHaveLength(1);
  expect(JSON.parse(posted[0]!.body).data).toEqual({ opportunity: { name: "Kitchen remodel", value_cents: 1_250_000, stage_key: "quoted" }, contact: { first_name: "Bea" } });
});

test("a resend after a lost outcome uses the same webhook-id", async () => {
  const c = await client("Lost outcome");
  const target = await endpoint(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name"]), pause("n_wait0001", 60)]));
  await contact(c.id);
  const { post, posted } = fakePost(200);
  await tick({ post });
  const run = await runOf(workflowId);
  expect(run.node_id).toBe("n_wait0001");

  // a crash after the post: the step run still 'started', the run back at the step with its lease gone
  const step = (await stepRuns(run.id)).find((s) => s.node_id === HOOK)!;
  ok(await admin.from("step_runs").update({ status: "started", provider_ref: null }).eq("id", step.id).select("id"), "undo the record");
  const past = new Date(Date.now() - 1_000).toISOString();
  ok(await admin.from("enrollments").update({ node_id: HOOK, visit_no: step.visit_no, wait: {}, next_run_at: past, locked_until: past }).eq("id", run.id).select("id"), "rewind the run");

  await tick({ post });
  expect(posted).toHaveLength(2);
  expect(posted[1]!.headers["webhook-id"]).toBe(posted[0]!.headers["webhook-id"]); // the receiver drops the repeat
  expect(posted[1]!.headers["webhook-id"]).toBe(`${run.id}:${HOOK}:${step.visit_no}`);
  const steps = (await stepRuns(run.id)).filter((s) => s.node_id === HOOK);
  expect(steps).toHaveLength(1);
  expect(steps[0]!.status).toBe("done");
  expect((await runOf(workflowId)).node_id).toBe("n_wait0001");
});

test("a delivery records its time and status on the endpoint", async () => {
  const c = await client("Status");
  const target = await endpoint(c.id);
  const before = await endpointRow(target.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name"])]));
  await contact(c.id);
  let answer = 503;
  const { post, posted } = fakePost(() => answer);
  await tick({ post, random: () => 0 });

  let run = await runOf(workflowId);
  expect(run.status).toBe("active"); // a 5xx waits on the retry ladder, with the same step
  expect(run.error_code).toBe("TRANSIENT");
  const first = await endpointRow(target.id);
  expect(first.last_status).toBe(503);
  expect(first.last_delivery_at).not.toBeNull();
  // only the status line changed (the updated_at trigger moves too: Task 15's carry)
  expect({ url: first.url, name: first.name }).toEqual({ url: before.url, name: before.name });

  answer = 200;
  await makeDue(run.id);
  await tick({ post, random: () => 0 });
  run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  const second = await endpointRow(target.id);
  expect(second.last_status).toBe(200);
  expect(Date.parse(second.last_delivery_at!)).toBeGreaterThanOrEqual(Date.parse(first.last_delivery_at!));
  expect(posted).toHaveLength(2);
  expect(posted[1]!.headers["webhook-id"]).toBe(posted[0]!.headers["webhook-id"]);
});

test("an SSRF target is refused and the run follows on_fail", async () => {
  const request = vi.spyOn(https, "request");
  const lookup = vi.spyOn(dns, "lookup");
  const c = await client("SSRF");
  const target = await endpoint(c.id, "https://127.0.0.1/hook?token=s3cret");
  const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name"]), tag("n_tag00001", "after")]));
  const contactId = await contact(c.id);
  const logger = log();
  await tick({ log: logger }); // the real safePost

  const run = await runOf(workflowId);
  expect(run.status).toBe("failed"); // on_fail: the step's default, stop (the dead letter)
  expect(run.error_code).toBe("WEBHOOK_ADDRESS_REFUSED");
  expect(request).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
  expect((await stepRuns(run.id)).find((s) => s.node_id === HOOK)).toMatchObject({ status: "failed", error_code: "WEBHOOK_ADDRESS_REFUSED" });
  expect(ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read the contact").tags).not.toContain("after");
  expect((await endpointRow(target.id)).last_status).toBe(0); // tried, no answer
  expectCodesOnly(logger, ["s3cret", "127.0.0.1", target.secret]);

  // with on_fail continue, the run goes on to the next step
  const d = await client("SSRF continue");
  const other = await endpoint(d.id, "https://[::ffff:169.254.169.254]/latest");
  const next = await publishWorkflow(fx, d, flow([hook(other.id, ["contact.first_name"], { on_fail: { mode: "continue" } }), tag("n_tag00001", "after")]));
  const otherContact = await contact(d.id);
  await tick();
  expect((await runOf(next.workflowId)).status).toBe("completed");
  expect(ok(await admin.from("contacts").select("tags").eq("id", otherContact).single(), "read the contact").tags).toContain("after");
  expect(request).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
});

test("a webhook that got no answer goes again with the same webhook-id (EN53)", async () => {
  const c = await client("Timeout");
  const target = await endpoint(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name"]), tag("n_tag00001", "after")]));
  await contact(c.id);
  let answer: number | Error = new ProviderError("WEBHOOK_TIMEOUT", null, true, null);
  const { post, posted } = fakePost(() => answer);
  await tick({ post, random: () => 0 });
  let run = await runOf(workflowId);
  expect([run.status, run.error_code, run.attempt]).toEqual(["active", "TRANSIENT", 1]); // on the retry ladder
  expect((await endpointRow(target.id)).last_status).toBe(0); // no answer came

  answer = 200;
  await makeDue(run.id);
  await tick({ post, random: () => 0 });
  run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect(posted).toHaveLength(2);
  expect(posted[1]!.headers["webhook-id"]).toBe(posted[0]!.headers["webhook-id"]); // the receiver drops it if the first one did arrive
  expect((await stepRuns(run.id)).filter((s) => s.node_id === HOOK).map((s) => s.status)).toEqual(["done"]);
  expect((await endpointRow(target.id)).last_status).toBe(200);
});

test("an answer whose body never ends still counts, and the endpoint keeps its real status", async () => {
  const c = await client("Endless body");
  const target = await endpoint(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name"])]));
  await contact(c.id);
  // The real guard over a fake network: the host resolves to a public address, and the receiver sends 200, then never ends its body.
  const lookup = ((_host: string, _options: unknown, callback: (error: null, addresses: { address: string; family: number }[]) => void) =>
    callback(null, [{ address: "93.184.216.34", family: 4 }])) as never;
  let endless: Readable | undefined;
  const request = ((options: https.RequestOptions, onResponse: (res: Readable) => void) =>
    Object.assign(new EventEmitter(), {
      destroy() {},
      end() {
        options.lookup!(String(options.hostname), { all: true }, () => {
          endless = Object.assign(new Readable({ read() {} }), { statusCode: 200, headers: {} });
          onResponse(endless);
        });
      },
    })) as never;
  await tick({ post: createSafePost({ lookup, request, timeoutMs: 200 }) });
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await endpointRow(target.id)).last_status).toBe(200);
  expect(endless?.destroyed).toBe(true);
});

test("a 401 or a redirect fails the step at once; a 429 waits for Retry-After on the ladder, and ends after its last rung", async () => {
  for (const status of [401, 302]) {
    const c = await client(`Refused ${status}`);
    const target = await endpoint(c.id);
    const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name"])]));
    await contact(c.id);
    const { post } = fakePost(status);
    await tick({ post });
    const run = await runOf(workflowId);
    expect([run.status, run.error_code]).toEqual(["failed", `WEBHOOK_HTTP_${status}`]);
    expect((await endpointRow(target.id)).last_status).toBe(status);
    // a webhook has no connection to mark invalid
    expect(ok(await admin.from("connections").select("id").eq("client_id", c.id), "read connections")).toEqual([]);
  }

  const c = await client("Slow down");
  const target = await endpoint(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name"])]));
  await contact(c.id);
  const now = Date.now();
  const post: SafePost = async () => ({ status: 429, retryAfterMs: 120_000 });
  await tick({ post, now: () => now });
  let run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["active", "RATE_LIMIT"]);
  expect(Date.parse(run.next_run_at!)).toBe(now + 120_000); // longer than the first rung (at most 1 minute)
  expect(run.attempt).toBe(1); // EN93: a 429 takes a rung like any retryable failure
  expect(await stepRuns(run.id)).toEqual([]); // freed: the receiver refused it, nothing was done

  // a receiver that always answers 429 is not tried forever: past the last rung the run fails, the dead letter
  ok(await admin.from("enrollments").update({ attempt: 6 }).eq("id", run.id).select("id"), "climb to the last rung");
  await makeDue(run.id);
  await tick({ post });
  run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["failed", "RATE_LIMIT"]);
  expect((await stepRuns(run.id)).map((s) => [s.status, s.error_code])).toEqual([["failed", "WEBHOOK_HTTP_429"]]);
});

test("a funding client's webhook never carries an invoice total", async () => {
  const c = await client("Funding", { pack_key: "funding" });
  const target = await endpoint(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name", "invoice.total_cents"])]));
  await contact(c.id);
  const { post, posted } = fakePost(200);
  await tick({ post });
  const run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["failed", "WEBHOOK_FIELD_NOT_ALLOWED"]);
  expect(posted).toHaveLength(0);

  // the same step without the total goes
  const d = await client("Funding names", { pack_key: "funding" });
  const other = await endpoint(d.id);
  await publishWorkflow(fx, d, flow([hook(other.id, ["contact.first_name", "invoice.status"])]));
  await contact(d.id);
  await tick({ post });
  expect(posted).toHaveLength(1);
});

// Task F2-P (Ruling EN970): our own agency's funding client may send the invoice total to its own endpoints (set by owners and admins)
test("our own funding client's webhook carries the invoice total", async () => {
  const restore = asOwnAgency(fx.agencyId);
  try {
    const c = await client("Our funding", { pack_key: "funding" });
    const target = await endpoint(c.id);
    const { workflowId } = await publishWorkflow(fx, c, flow([hook(target.id, ["contact.first_name", "invoice.total_cents"])]));
    await contact(c.id);
    const { post, posted } = fakePost(200);
    await tick({ post });
    expect((await runOf(workflowId)).status).toBe("completed");
    expect(posted).toHaveLength(1);
    expect(Object.keys((JSON.parse(posted[0]!.body) as { data: { invoice: object } }).data.invoice)).toEqual(["total_cents"]);
  } finally {
    restore();
  }
});

test("another client's endpoint, an inbound one or a switched-off one is never posted to", async () => {
  const mine = await client("Mine");
  const theirs = await client("Theirs");
  const foreign = await endpoint(theirs.id);
  const [inbound] = ok(await owner.client.rpc("webhook_endpoint_create", { p_client_id: mine.id, p_direction: "in", p_name: "Form" }), "make an inbound endpoint");
  const off = await endpoint(mine.id);
  ok(await admin.from("webhook_endpoints").update({ enabled: false }).eq("id", off.id).select("id"), "switch it off");
  const cases: [number, string][] = [
    [foreign.id, "WEBHOOK_ENDPOINT_MISSING"],
    [inbound!.id, "WEBHOOK_ENDPOINT_MISSING"],
    [off.id, "WEBHOOK_ENDPOINT_OFF"],
  ];
  const { post, posted } = fakePost(200);
  for (const [endpointId, code] of cases) {
    const { workflowId } = await publishWorkflow(fx, mine, flow([hook(endpointId, ["contact.first_name"])]));
    await contact(mine.id, { first_name: `For ${endpointId}` });
    await tick({ post });
    const run = await runOf(workflowId);
    expect([run.status, run.error_code]).toEqual(["failed", code]);
    ok(await admin.from("workflows").update({ enabled: false }).eq("id", workflowId).select("id"), "switch the workflow off");
  }
  expect(posted).toHaveLength(0);
  expect((await endpointRow(foreign.id)).last_status).toBeNull();
});

test("a step sends only the values its endpoint allows, and an endpoint that allows none sends no values (EN57)", async () => {
  const c = await client("Allow list");
  const narrow = await endpoint(c.id, "https://hooks.example.test/narrow", ["contact.first_name"]);
  const none = await endpoint(c.id, "https://hooks.example.test/none", []);
  const ticked: WebhookField[] = ["contact.first_name", "contact.email", "contact.phone"];
  await publishWorkflow(fx, c, flow([hook(narrow.id, ticked), { ...hook(none.id, ticked), id: "n_hook0002" }]));
  await contact(c.id, { first_name: "Ana", email: "ana.lima@example.com", phone: "+12125550123" });
  const { post, posted } = fakePost(200);
  await tick({ post, log: log() });

  expect(posted.map((p) => [p.url, (JSON.parse(p.body) as { data: unknown }).data])).toEqual([
    ["https://hooks.example.test/narrow", { contact: { first_name: "Ana" } }],
    ["https://hooks.example.test/none", {}],
  ]);
  expect(posted.map((p) => p.body).join("")).not.toMatch(/ana\.lima|5550123/);
});
