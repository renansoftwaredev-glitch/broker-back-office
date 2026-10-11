import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { GET, POST } from "@/app/api/engine/route";
import { Fixture, localAdmin, ok } from "./db";
import { publishWorkflow } from "./engine-fixture";

// POST /api/engine (Task 10): the secret check, and one real tick (a contact-created workflow that tags the contact).

const SECRET = "engine-secret-for-tests-0123456789";
const admin = localAdmin();
let fx: Fixture;

const call = (authorization?: string) =>
  POST(new Request("http://localhost/api/engine", { method: "POST", headers: authorization ? { Authorization: authorization } : {} }));

const tagging = {
  schema: 1 as const,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact" as const, reentry: "after_end" as const, stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes: [{ id: "n_tag0001", type: "action" as const, kind: "add_tag", params: { tag: "new_lead" } }],
};

async function contact(clientId: number, name: string): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: name }).select("id").single(), "make a contact").id;
}
const tags = async (id: number) => ok(await admin.from("contacts").select("tags").eq("id", id).single(), "read a contact").tags;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  // Events left by earlier runs or the demo seed would take the first rounds of a tick: match them now, once.
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
afterAll(async () => {
  await fx?.cleanup();
});
beforeEach(() => {
  vi.stubEnv("WORKER_SECRET", SECRET);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fx.resetClients();
});

test("without WORKER_SECRET the route answers 500 and says nothing more", async () => {
  for (const configured of ["", " \n"]) {
    vi.stubEnv("WORKER_SECRET", configured);
    const response = await call("Bearer anything");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Engine not configured" });
  }
});

test("a wrong bearer token answers 401", async () => {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Guarded" }).select("id").single(), "make a client");
  const { workflowId } = await publishWorkflow(fx, c, tagging);
  const contactId = await contact(c.id, "Ana");
  for (const header of [undefined, "", "Bearer", "Bearer wrong", `Bearer ${SECRET}x`, `Basic ${SECRET}`, SECRET]) {
    const response = await call(header);
    expect(response.status, String(header)).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  }
  expect(await tags(contactId)).toEqual([]);
  expect(ok(await admin.from("enrollments").select("id").eq("workflow_id", workflowId), "read the runs")).toEqual([]);
});

test("GET answers 405 with Allow: POST", async () => {
  const response = GET();
  expect(response.status).toBe(405);
  expect(response.headers.get("Allow")).toBe("POST");
});

test("a right bearer runs one tick and returns its counts", async () => {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Runs" }).select("id").single(), "make a client");
  const { workflowId } = await publishWorkflow(fx, c, tagging);
  const contactId = await contact(c.id, "Ana"); // a queued contact.created event
  const response = await call(`Bearer ${SECRET}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ events: 1, started: 1, steps: 1 });
  expect(ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId).single(), "read the run").status).toBe("completed");
  expect(await tags(contactId)).toEqual(["new_lead"]);
});

test("a workflow switched on now ignores the events queued before it, as the demo seed's are (EN39)", async () => {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Backlog" }).select("id").single(), "make a client");
  const before = await contact(c.id, "Early"); // its contact.created event waits in the queue, unmatched
  const { workflowId } = await publishWorkflow(fx, c, tagging);
  expect(await (await call(`Bearer ${SECRET}`)).json()).toEqual({ events: 0, started: 0, steps: 0 });
  expect(await tags(before)).toEqual([]);
  const after = await contact(c.id, "Late");
  expect(await (await call(`Bearer ${SECRET}`)).json()).toEqual({ events: 1, started: 1, steps: 1 });
  expect(await tags(after)).toEqual(["new_lead"]);
  expect(ok(await admin.from("enrollments").select("contact_id").eq("workflow_id", workflowId), "read the runs")).toEqual([{ contact_id: after }]);
});

test("a failed tick answers 500 and logs a code only", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  const response = await call(`Bearer ${SECRET}`);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Engine failed" });
  expect(log).toHaveBeenCalledWith("engine failed", { code: "UNEXPECTED" });
  expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
  log.mockRestore();
});
