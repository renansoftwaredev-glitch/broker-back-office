import { inspect } from "node:util";
import { afterEach, expect, test, vi } from "vitest";
import { createGhlClient, type GhlClient } from "@/lib/ghl/client";
import { GHL_API_VERSION, GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";

const TOKEN = "pit-secret-token-123";
const BASE = "https://ghl.test";

type Call = { url: URL; method: string; headers: Headers; body: unknown; signal: AbortSignal | null | undefined };

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" }, ...init });

// A client whose fetch answers from `responses` in order (an Error is thrown as a network failure; once the
// list runs out every call gets `{}`), and whose sleep records the wait instead of waiting.
function setup(responses: (Response | Error)[] = []) {
  const queue = [...responses];
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: new URL(String(input)),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      signal: init?.signal,
    });
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next ?? json({});
  });
  const client = createGhlClient({
    token: TOKEN,
    locationId: "loc1",
    baseUrl: BASE,
    fetchFn: fetchFn as unknown as typeof fetch,
    sleep: async (ms) => void sleeps.push(ms),
  });
  return { client, calls, sleeps, fetchFn };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------- transport

test("sends auth and version headers", async () => {
  const { client, calls } = setup([json({ location: { id: "loc1", name: "Acme" } })]);
  await client.getLocation();
  const { headers, url, method } = calls[0]!;
  expect(headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
  expect(headers.get("Version")).toBe("v3");
  expect(GHL_API_VERSION).toBe("v3");
  expect(headers.get("Accept")).toBe("application/json");
  expect(method).toBe("GET");
  expect(url.href).toBe(`${BASE}/locations/loc1`);
});

test("a request with a body is sent as JSON", async () => {
  const { client, calls } = setup([json({ tags: ["a"] })]);
  await client.addContactTags("c1", ["a"]);
  expect(calls[0]!.headers.get("Content-Type")).toBe("application/json");
});

test("every attempt waits for the throttle", async () => {
  const take = vi.fn(async () => {});
  const client = createGhlClient({
    token: TOKEN,
    locationId: "loc1",
    baseUrl: BASE,
    throttle: { take },
    sleep: async () => {},
    fetchFn: vi.fn()
      .mockResolvedValueOnce(json({}, { status: 500 }))
      .mockResolvedValueOnce(json({ location: { id: "loc1", name: "A" } })) as unknown as typeof fetch,
  });
  await client.getLocation();
  expect(take).toHaveBeenCalledTimes(2);
});

test("every request carries a timeout signal", async () => {
  const { client, calls } = setup([json({ location: { id: "loc1", name: "A" } })]);
  await client.getLocation();
  expect(calls[0]!.signal).toBeInstanceOf(AbortSignal);
});

test("ids from GoHighLevel are escaped in the path", async () => {
  const { client, calls } = setup([json({ tags: [] })]);
  await client.addContactTags("a/b?c", ["x"]);
  expect(calls[0]!.url.pathname).toBe("/contacts/a%2Fb%3Fc/tags");
});

test("a token with line breaks or spaces is refused without echoing it", () => {
  for (const token of ["", "has space", `bad\nvalue-${TOKEN}`]) {
    let message = "";
    try {
      createGhlClient({ token, locationId: "loc1" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toBe("");
    expect(message).not.toContain(TOKEN);
  }
});

// ---------------------------------------------------------------- errors and retries

test("429 throws GhlRateLimitError with Retry-After", async () => {
  const { client, fetchFn, sleeps } = setup([json({ message: "slow down" }, { status: 429, headers: { "Retry-After": "30" } })]);
  await expect(client.getLocation()).rejects.toMatchObject({ retryAfterMs: 30_000 });
  await expect(setup([json({}, { status: 429 })]).client.getLocation()).rejects.toBeInstanceOf(GhlRateLimitError);
  expect(fetchFn).toHaveBeenCalledTimes(1); // never retried here: the worker pauses the job
  expect(sleeps).toEqual([]);
});

test("429 without a usable Retry-After waits 10 s", async () => {
  for (const headers of [undefined, { "Retry-After": "soon" }, { "Retry-After": "-5" }]) {
    const { client } = setup([json({}, { status: 429, headers })]);
    await expect(client.getLocation()).rejects.toMatchObject({ retryAfterMs: 10_000 });
  }
});

test("retries 5xx three times then throws", async () => {
  const { client, fetchFn, sleeps } = setup([
    json({ message: "down" }, { status: 503 }),
    json({}, { status: 500 }),
    json({}, { status: 502 }),
    json({ message: "still down", error: "Service Unavailable" }, { status: 503 }),
  ]);
  const error = await client.getLocation().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhlRequestError);
  expect(error).toMatchObject({ status: 503, ghlCode: "Service Unavailable" });
  expect(fetchFn).toHaveBeenCalledTimes(4);
  expect(sleeps).toEqual([500, 1000, 2000]);
});

test("a 5xx that clears on retry returns the data", async () => {
  const { client, fetchFn, sleeps } = setup([json({}, { status: 500 }), json({ location: { id: "loc1", name: "Acme" } })]);
  expect(await client.getLocation()).toMatchObject({ id: "loc1", name: "Acme" });
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(sleeps).toEqual([500]);
});

test("network errors are retried three times, then reported as status 0", async () => {
  const net = () => new TypeError(`fetch failed: Authorization: Bearer ${TOKEN}`);
  const { client, fetchFn, sleeps } = setup([net(), net(), net(), net()]);
  const error = await client.getLocation().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhlRequestError);
  expect(error).toMatchObject({ status: 0 });
  expect(fetchFn).toHaveBeenCalledTimes(4);
  expect(sleeps).toEqual([500, 1000, 2000]);
});

test("401 throws GhlAuthError without retry", async () => {
  const { client, fetchFn, sleeps } = setup([json({ message: "Invalid JWT", error: "Unauthorized" }, { status: 401 })]);
  const error = await client.getLocation().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhlAuthError);
  expect(error).toMatchObject({ status: 401 });
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(sleeps).toEqual([]);
});

test("403 throws GhlAuthError without retry", async () => {
  const { client, fetchFn } = setup([json({ message: "This token does not have access to this location" }, { status: 403 })]);
  await expect(client.getLocation()).rejects.toBeInstanceOf(GhlAuthError);
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

test("other 4xx throw GhlRequestError with the status and GoHighLevel's message, without retry", async () => {
  const { client, fetchFn } = setup([json({ message: ["email must be an email", "phone invalid"], error: "Unprocessable Entity" }, { status: 422 })]);
  const error = await client.getLocation().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhlRequestError);
  expect(error).toMatchObject({ status: 422, ghlCode: "Unprocessable Entity" });
  expect((error as Error).message).toContain("422");
  expect((error as Error).message).toContain("email must be an email; phone invalid");
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

test("GoHighLevel's error code is cut to 300 characters and the token is cut out of it", async () => {
  const { client } = setup([json({ message: "bad", error: `Invalid token ${TOKEN} / Bearer ${TOKEN} ${"x".repeat(500)}` }, { status: 422 })]);
  const error = (await client.getLocation().catch((e: unknown) => e)) as GhlRequestError;
  expect(error).toBeInstanceOf(GhlRequestError);
  expect(error.ghlCode).not.toContain(TOKEN);
  expect(error.ghlCode).toContain("[redacted]");
  expect(error.ghlCode!.length).toBeLessThanOrEqual(300);
  expect(error.message.length).toBeLessThan(400);
});

test("an error body that is not JSON still gives a status error", async () => {
  const { client } = setup([new Response("<html>Bad gateway</html>", { status: 404 })]);
  await expect(client.getLocation()).rejects.toMatchObject({ status: 404 });
});

test("a success body that is not JSON is an error", async () => {
  const { client } = setup([new Response("<html>hello</html>", { status: 200 })]);
  await expect(client.getLocation()).rejects.toBeInstanceOf(GhlRequestError);
});

test("a success body without the expected object is an error", async () => {
  const { client } = setup([json({})]);
  await expect(client.getLocation()).rejects.toBeInstanceOf(GhlRequestError);
});

test("the Authorization header and the token never appear in a thrown error or in the logs", async () => {
  const log = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "debug")];
  const echo = { message: `Invalid token ${TOKEN} for Bearer ${TOKEN}`, error: `Invalid token ${TOKEN} (Bearer ${TOKEN})` };
  const failures: (() => Response | Error)[] = [
    () => json(echo, { status: 401 }),
    () => json(echo, { status: 403 }),
    () => json(echo, { status: 422 }),
    () => json(echo, { status: 429, headers: { "Retry-After": "5" } }),
    () => json(echo, { status: 500 }),
    () => new TypeError(`fetch failed (Authorization: Bearer ${TOKEN})`),
    () => new Response(`Authorization: Bearer ${TOKEN}`, { status: 200 }),
  ];
  for (const fail of failures) {
    const { client } = setup([fail(), fail(), fail(), fail()]);
    const error = (await client.getLocation().catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(Error);
    for (const text of [error.message, String(error), error.stack ?? "", inspect(error, { depth: 5 }), (error as { ghlCode?: string }).ghlCode ?? ""]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain("Bearer");
      expect(text).not.toMatch(/authorization/i);
    }
  }
  for (const spy of log) expect(spy).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------- what is retried

// A create that fails with a 5xx, a network error or a timeout may have been done by GHL anyway; the record is only
// mapped in sync_map after an answer arrives, so a retry could make a second one. Creates are tried once.
const creates: [string, (c: GhlClient) => Promise<unknown>][] = [
  ["createCustomField", (c) => c.createCustomField({ name: "Plan", dataType: "TEXT", model: "contact" })],
  ["createPipeline", (c) => c.createPipeline({ name: "Sales", stages: [{ name: "New" }] })],
  ["createOpportunity", (c) => c.createOpportunity({ pipelineId: "p1", contactId: "c1", name: "Deal", status: "open" })],
  ["createTask", (c) => c.createTask("c1", { title: "Call", dueDate: "2026-10-08T15:00:00.000Z", completed: false })],
  ["createNote", (c) => c.createNote("c1", "Called back")],
];

test.each(creates)("%s is tried once: a 5xx is not retried", async (_name, call) => {
  const { client, fetchFn, sleeps } = setup([json({ message: "down" }, { status: 503 })]);
  await expect(call(client)).rejects.toMatchObject({ status: 503 });
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(sleeps).toEqual([]);
});

test.each(creates)("%s is tried once: a network error or timeout is not retried", async (_name, call) => {
  const { client, fetchFn, sleeps } = setup([new TypeError("fetch failed")]);
  await expect(call(client)).rejects.toMatchObject({ status: 0 });
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(sleeps).toEqual([]);
});

// Reads, the upsert (GHL matches an existing contact), adding a tag that is already there, and a PUT give the same
// result when repeated, so they are retried.
const repeatable: [string, (c: GhlClient) => Promise<unknown>, unknown][] = [
  ["getLocation", (c) => c.getLocation(), { location: { id: "loc1", name: "A" } }],
  ["listCustomFields", (c) => c.listCustomFields("contact"), { customFields: [] }],
  ["upsertContact", (c) => c.upsertContact({ email: "a@x.com" }), { new: true, contact: { id: "c1" } }],
  ["addContactTags", (c) => c.addContactTags("c1", ["a"]), { tags: ["a"] }],
  ["searchContacts", (c) => c.searchContacts({ limit: 10 }), { contacts: [], total: 0 }],
  ["listPipelines", (c) => c.listPipelines(), { pipelines: [] }],
  ["updateOpportunity", (c) => c.updateOpportunity("o1", { status: "won" }), { opportunity: { id: "o1" } }],
  ["getContact", (c) => c.getContact("c1"), { contact: { id: "c1" } }],
  ["getOpportunity", (c) => c.getOpportunity("o1"), { opportunity: { id: "o1" } }],
  ["getTask", (c) => c.getTask("c1", "t1"), { task: { id: "t1" } }],
  ["getNote", (c) => c.getNote("c1", "n1"), { note: { id: "n1" } }],
  ["updateContact", (c) => c.updateContact("c1", { email: "a@x.com" }), { succeeded: true, contact: { id: "c1" } }],
  ["updateTask", (c) => c.updateTask("c1", "t1", { completed: true }), { task: { id: "t1" } }],
  ["updateNote", (c) => c.updateNote("c1", "n1", "Called back"), { note: { id: "n1" } }],
  ["searchOpportunities", (c) => c.searchOpportunities({ limit: 10 }), { opportunities: [], meta: { total: 0 } }],
  ["listTasks", (c) => c.listTasks("c1"), { tasks: [] }],
  ["listNotes", (c) => c.listNotes("c1"), { notes: [] }],
];

test.each(repeatable)("%s is retried after a 5xx or a network error", async (_name, call, ok) => {
  const { client, fetchFn, sleeps } = setup([json({}, { status: 503 }), new TypeError("fetch failed"), json(ok)]);
  await call(client);
  expect(fetchFn).toHaveBeenCalledTimes(3);
  expect(sleeps).toEqual([500, 1000]);
});

// ---------------------------------------------------------------- endpoints

test("getLocation reads GET /locations/:id", async () => {
  const { client } = setup([json({ location: { id: "loc1", name: "Acme", timezone: "America/Chicago" } })]);
  expect(await client.getLocation()).toEqual({ id: "loc1", name: "Acme", timezone: "America/Chicago" });
});

test("listCustomFields reads GET /locations/:id/customFields?model=", async () => {
  const fields = [{ id: "f1", name: "Plan", fieldKey: "contact.plan", dataType: "TEXT", model: "contact" }];
  const { client, calls } = setup([json({ customFields: fields }), json({})]);
  expect(await client.listCustomFields("contact")).toEqual(fields);
  expect(calls[0]!.url.pathname).toBe("/locations/loc1/customFields");
  expect(calls[0]!.url.searchParams.get("model")).toBe("contact");
  expect(await client.listCustomFields("opportunity")).toEqual([]); // no list in the answer
  expect(calls[1]!.url.searchParams.get("model")).toBe("opportunity");
});

test("createCustomField posts name, dataType, model and options", async () => {
  const { client, calls } = setup([
    json({ customField: { id: "f2", name: "Plan", dataType: "SINGLE_OPTIONS" } }, { status: 201 }),
    json({ customField: { id: "f3", name: "Notes", dataType: "TEXT" } }, { status: 201 }),
  ]);
  expect(await client.createCustomField({ name: "Plan", dataType: "SINGLE_OPTIONS", model: "contact", options: ["Gold", "Silver"] })).toMatchObject({ id: "f2" });
  expect(calls[0]).toMatchObject({ method: "POST", body: { name: "Plan", dataType: "SINGLE_OPTIONS", model: "contact", options: ["Gold", "Silver"] } });
  expect(calls[0]!.url.pathname).toBe("/locations/loc1/customFields");
  await client.createCustomField({ name: "Notes", dataType: "TEXT", model: "opportunity" });
  expect(calls[1]!.body).toEqual({ name: "Notes", dataType: "TEXT", model: "opportunity" }); // no empty options key
});

test("upsertContact posts to /contacts/upsert with the location, and never sends tags", async () => {
  const { client, calls } = setup([json({ new: true, contact: { id: "c1" }, traceId: "t" }), json({ new: false, contact: { id: "c2" } })]);
  const input = { email: "a@x.com", firstName: "A", customFields: [{ id: "f1", fieldValue: "Gold" }], tags: ["vip"], locationId: "other" };
  expect(await client.upsertContact(input as never)).toEqual({ id: "c1", isNew: true });
  expect(calls[0]).toMatchObject({ method: "POST", body: { email: "a@x.com", firstName: "A", customFields: [{ id: "f1", fieldValue: "Gold" }], locationId: "loc1" } });
  expect(calls[0]!.body).not.toHaveProperty("tags"); // upsert would overwrite the contact's tags; they go through addContactTags
  expect(calls[0]!.url.pathname).toBe("/contacts/upsert");
  expect(await client.upsertContact({ phone: "+12125551234" })).toEqual({ id: "c2", isNew: false });
});

test("updateContact puts to /contacts/:id without tags, company name or location", async () => {
  const { client, calls } = setup([json({ succeeded: true, contact: { id: "c1" } })]);
  const input = { email: "a@x.com", firstName: "A", customFields: [{ id: "f1", fieldValue: "Gold" }], tags: ["vip"], companyName: "Acme", locationId: "other" };
  await client.updateContact("c1", input as never);
  expect(calls[0]).toMatchObject({ method: "PUT", body: { email: "a@x.com", firstName: "A", customFields: [{ id: "f1", fieldValue: "Gold" }] } });
  expect(calls[0]!.url.pathname).toBe("/contacts/c1");
  // the update endpoint does not take these (GHL refuses properties it does not know), and tags would overwrite the contact's
  for (const key of ["tags", "companyName", "locationId"]) expect(calls[0]!.body).not.toHaveProperty(key);
});

test("updateContact: 404 is a GhlRequestError the caller can recognise", async () => {
  const error = await setup([json({ message: "Contact not found" }, { status: 404 })]).client.updateContact("gone", { email: "a@x.com" }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhlRequestError);
  expect((error as GhlRequestError).status).toBe(404);
});

test("upsertContact fails when GoHighLevel returns no contact id", async () => {
  await expect(setup([json({ new: true, contact: {} })]).client.upsertContact({ email: "a@x.com" })).rejects.toBeInstanceOf(GhlRequestError);
});

test("addContactTags posts the tags, and skips the call when there are none", async () => {
  const { client, calls } = setup([json({ tags: ["a", "b"] })]);
  await client.addContactTags("c1", ["a", "b"]);
  expect(calls[0]).toMatchObject({ method: "POST", body: { tags: ["a", "b"] } });
  expect(calls[0]!.url.pathname).toBe("/contacts/c1/tags");
  await client.addContactTags("c1", []);
  expect(calls).toHaveLength(1);
});

test("searchContacts pages with the searchAfter cursor of the last contact", async () => {
  const page1 = [
    { id: "c1", searchAfter: [1000, "c1"] },
    { id: "c2", searchAfter: [2000, "c2"] },
  ];
  const { client, calls } = setup([json({ contacts: page1, total: 3 }), json({ contacts: [{ id: "c3", searchAfter: [3000, "c3"] }], total: 3 })]);
  const first = await client.searchContacts({ limit: 2 });
  expect(calls[0]).toMatchObject({ method: "POST", body: { locationId: "loc1", pageLimit: 2 } });
  expect(calls[0]!.body).not.toHaveProperty("searchAfter");
  expect(calls[0]!.url.pathname).toBe("/contacts/search");
  expect(first).toMatchObject({ contacts: page1, total: 3 });
  expect(first.nextStartAfterId).toEqual(expect.any(String));

  const second = await client.searchContacts({ startAfterId: first.nextStartAfterId, limit: 2 });
  expect(calls[1]!.body).toMatchObject({ locationId: "loc1", pageLimit: 2, searchAfter: [2000, "c2"] });
  expect(second.contacts).toHaveLength(1);
  expect(second.nextStartAfterId).toBeNull(); // a short page is the last page
});

test("searchContacts: the page size is limited to 100, and a full page without a cursor is an error", async () => {
  const { client, calls } = setup([json({ contacts: [], total: 0 })]);
  await client.searchContacts({ limit: 5000 });
  expect(calls[0]!.body).toMatchObject({ pageLimit: 100 });
  const full = setup([json({ contacts: [{ id: "c1" }], total: 9 })]);
  await expect(full.client.searchContacts({ limit: 1 })).rejects.toBeInstanceOf(GhlRequestError);
});

test("searchContacts refuses a cursor it did not issue", async () => {
  const { client, fetchFn } = setup();
  await expect(client.searchContacts({ startAfterId: "not json", limit: 10 })).rejects.toThrow(/cursor/);
  expect(fetchFn).not.toHaveBeenCalled();
});

test("listPipelines reads GET /opportunities/pipelines?locationId=", async () => {
  const pipelines = [{ id: "p1", name: "Sales", stages: [{ id: "s1", name: "New", position: 0 }] }];
  const { client, calls } = setup([json({ pipelines })]);
  expect(await client.listPipelines()).toEqual(pipelines);
  expect(calls[0]!.url.pathname).toBe("/opportunities/pipelines");
  expect(calls[0]!.url.searchParams.get("locationId")).toBe("loc1");
});

test("createPipeline posts the name and the stages in order", async () => {
  const created = { id: "p2", name: "Service", stages: [{ id: "s1", name: "Booked", position: 0 }] };
  const { client, calls } = setup([json(created), json({ pipeline: created })]);
  expect(await client.createPipeline({ name: "Service", stages: [{ name: "Booked" }, { name: "Done" }] })).toEqual(created);
  expect(calls[0]).toMatchObject({
    method: "POST",
    body: { name: "Service", locationId: "loc1", stages: [{ name: "Booked", position: 0 }, { name: "Done", position: 1 }] },
  });
  expect(calls[0]!.url.pathname).toBe("/opportunities/pipelines");
  expect(await client.createPipeline({ name: "Service", stages: [{ name: "Booked" }] })).toEqual(created); // also accepts a wrapped answer
});

test("createOpportunity posts to /opportunities/ and updateOpportunity puts to /opportunities/:id", async () => {
  const { client, calls } = setup([json({ opportunity: { id: "o1" } }, { status: 201 }), json({ opportunity: { id: "o1", status: "won" } })]);
  const input = { pipelineId: "p1", pipelineStageId: "s1", contactId: "c1", name: "Deal", status: "open" as const, monetaryValue: 250.5, customFields: [{ id: "f9", fieldValue: "High" }] };
  expect(await client.createOpportunity(input)).toEqual({ id: "o1" });
  expect(calls[0]).toMatchObject({ method: "POST", body: { ...input, locationId: "loc1" } });
  expect(calls[0]!.url.pathname).toBe("/opportunities/");

  expect(await client.updateOpportunity("o1", { status: "won", customFields: [{ id: "f9", fieldValue: "Low" }] })).toMatchObject({ id: "o1", status: "won" });
  expect(calls[1]).toMatchObject({ method: "PUT", body: { status: "won", customFields: [{ id: "f9", fieldValue: "Low" }] } });
  expect(calls[1]!.url.pathname).toBe("/opportunities/o1");
});

test("searchOpportunities pages with startAfter and startAfterId from meta", async () => {
  const page1 = [{ id: "o1" }, { id: "o2" }];
  const { client, calls } = setup([
    json({ opportunities: page1, meta: { total: 3, startAfter: 1700000000000, startAfterId: "o2" } }),
    json({ opportunities: [{ id: "o3" }], meta: { total: 3, startAfter: 1700000009000, startAfterId: "o3" } }),
  ]);
  const first = await client.searchOpportunities({ limit: 2 });
  expect(calls[0]!.method).toBe("GET");
  expect(calls[0]!.url.pathname).toBe("/opportunities/search");
  expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ locationId: "loc1", limit: "2", status: "all" });
  expect(first).toMatchObject({ opportunities: page1, total: 3 });

  const second = await client.searchOpportunities({ startAfterId: first.nextStartAfterId, limit: 2 });
  expect(Object.fromEntries(calls[1]!.url.searchParams)).toEqual({ locationId: "loc1", limit: "2", status: "all", startAfter: "1700000000000", startAfterId: "o2" });
  expect(second.nextStartAfterId).toBeNull();
});

test("searchOpportunities can be scoped to one contact (contactId)", async () => {
  const { client, calls } = setup([json({ opportunities: [{ id: "o1" }], meta: { total: 1 } })]);
  await client.searchOpportunities({ limit: 100, contactId: "c9" });
  expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ locationId: "loc1", limit: "100", status: "all", contactId: "c9" });
});

test("searchOpportunities: a full page without a cursor in meta is an error", async () => {
  const { client } = setup([json({ opportunities: [{ id: "o1" }], meta: { total: 5 } })]);
  await expect(client.searchOpportunities({ limit: 1 })).rejects.toBeInstanceOf(GhlRequestError);
});

test("createTask and listTasks use /contacts/:id/tasks", async () => {
  const task = { id: "t1", title: "Call", dueDate: "2026-10-08T15:00:00.000Z", completed: false };
  const { client, calls } = setup([json({ task }, { status: 201 }), json({ tasks: [task] })]);
  expect(await client.createTask("c1", { title: "Call", dueDate: "2026-10-08T15:00:00.000Z", completed: false })).toEqual(task);
  expect(calls[0]).toMatchObject({ method: "POST", body: { title: "Call", dueDate: "2026-10-08T15:00:00.000Z", completed: false } });
  expect(calls[0]!.url.pathname).toBe("/contacts/c1/tasks");
  expect(await client.listTasks("c1")).toEqual([task]);
  expect(calls[1]).toMatchObject({ method: "GET" });
  expect(calls[1]!.url.pathname).toBe("/contacts/c1/tasks");
});

test("getContact, getOpportunity, getTask and getNote read one record; a missing one is a 404 GhlRequestError", async () => {
  const note = { id: "n1", body: "Hi", contactId: "c1" };
  const { client, calls } = setup([
    json({ contact: { id: "c1", email: "a@x.com" } }),
    json({ opportunity: { id: "o1", name: "Deal" } }),
    json({ task: { id: "t1", title: "Call" } }),
    json({ note }),
    json(note),
  ]);
  expect(await client.getContact("c1")).toEqual({ id: "c1", email: "a@x.com" });
  expect(await client.getOpportunity("o1")).toEqual({ id: "o1", name: "Deal" });
  expect(await client.getTask("c1", "t1")).toEqual({ id: "t1", title: "Call" });
  expect(await client.getNote("c1", "n1")).toEqual(note);
  expect(await client.getNote("c1", "n1")).toEqual(note); // also accepts an unwrapped note
  expect(calls.map((c) => [c.method, c.url.pathname])).toEqual([
    ["GET", "/contacts/c1"],
    ["GET", "/opportunities/o1"],
    ["GET", "/contacts/c1/tasks/t1"],
    ["GET", "/contacts/c1/notes/n1"],
    ["GET", "/contacts/c1/notes/n1"],
  ]);

  for (const read of [(c: GhlClient) => c.getContact("x"), (c: GhlClient) => c.getOpportunity("x"), (c: GhlClient) => c.getTask("c", "x"), (c: GhlClient) => c.getNote("c", "x")]) {
    const error = await read(setup([json({ message: "Not found" }, { status: 404 })]).client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GhlRequestError);
    expect((error as GhlRequestError).status).toBe(404);
  }
});

test("updateTask and updateNote put to the task and note of the contact", async () => {
  const task = { id: "t1", title: "Call", dueDate: "2026-10-09T15:00:00.000Z", completed: true };
  const note = { id: "n1", body: "Called back twice", contactId: "c1" };
  const { client, calls } = setup([json({ task }), json({ note }), json(note)]);
  expect(await client.updateTask("c1", "t1", { title: "Call", dueDate: "2026-10-09T15:00:00.000Z", completed: true })).toEqual(task);
  expect(calls[0]).toMatchObject({ method: "PUT", body: { title: "Call", dueDate: "2026-10-09T15:00:00.000Z", completed: true } });
  expect(calls[0]!.url.pathname).toBe("/contacts/c1/tasks/t1");
  expect(await client.updateNote("c1", "n1", "Called back twice")).toEqual(note);
  expect(calls[1]).toMatchObject({ method: "PUT", body: { body: "Called back twice" } });
  expect(calls[1]!.url.pathname).toBe("/contacts/c1/notes/n1");
  expect(await client.updateNote("c1", "n1", "Called back twice")).toEqual(note); // also accepts an unwrapped note
});

test("createNote and listNotes use /contacts/:id/notes", async () => {
  const note = { id: "n1", body: "Called back", contactId: "c1" };
  const { client, calls } = setup([json({ note }, { status: 201 }), json(note, { status: 201 }), json({ notes: [note] })]);
  expect(await client.createNote("c1", "Called back")).toEqual(note);
  expect(calls[0]).toMatchObject({ method: "POST", body: { body: "Called back" } });
  expect(calls[0]!.url.pathname).toBe("/contacts/c1/notes");
  expect(await client.createNote("c1", "Called back")).toEqual(note); // also accepts an unwrapped note
  expect(await client.listNotes("c1")).toEqual([note]);
  expect(calls[2]!.url.pathname).toBe("/contacts/c1/notes");
});

test("the base URL is the option, else GHL_BASE_URL, else the real GoHighLevel address", async () => {
  const originOf = async (opts: { baseUrl?: string }) => {
    const fetchFn = vi.fn<typeof fetch>(async () => json({ location: { id: "loc1", name: "A" } }));
    await createGhlClient({ token: TOKEN, locationId: "loc1", fetchFn, ...opts }).getLocation();
    return new URL(String(fetchFn.mock.calls[0]![0])).origin;
  };
  vi.stubEnv("GHL_BASE_URL", "https://mock.ghl.test");
  expect(await originOf({})).toBe("https://mock.ghl.test");
  expect(await originOf({ baseUrl: "https://other.test" })).toBe("https://other.test");
  vi.stubEnv("GHL_BASE_URL", ""); // an empty line in .env.local counts as unset
  expect(await originOf({})).toBe("https://services.leadconnectorhq.com");
  vi.stubEnv("GHL_BASE_URL", undefined);
  expect(await originOf({})).toBe("https://services.leadconnectorhq.com");
});

// ---------------------------------------------------------------- the run's deadline

// A client given the worker's deadline, with a clock the test moves. 5xx answers and network errors are what retries answer.
function withDeadline(responses: (Response | Error)[], deadline: number, clock: { now: number }) {
  const sleeps: number[] = [];
  const fetchFn = vi.fn(async () => {
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next ?? json({});
  });
  const client = createGhlClient({
    token: TOKEN,
    locationId: "loc1",
    baseUrl: BASE,
    fetchFn: fetchFn as unknown as typeof fetch,
    sleep: async (ms) => void sleeps.push(ms),
    deadline,
    now: () => clock.now,
  });
  return { client, fetchFn, sleeps };
}

const server503 = () => new Response("{}", { status: 503 });

test("before the deadline a failing read is retried as usual", async () => {
  const { client, fetchFn, sleeps } = withDeadline([server503(), json({ customFields: [] })], 100_000, { now: 0 });
  await client.listCustomFields("contact");
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(sleeps).toEqual([500]);
});

test("after the deadline a 5xx is answered with its error and not retried", async () => {
  const { client, fetchFn, sleeps } = withDeadline([server503(), json({})], 100_000, { now: 100_001 });
  await expect(client.listCustomFields("contact")).rejects.toMatchObject({ status: 503 });
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(sleeps).toEqual([]);
});

test("a retry whose wait would end after the deadline is not started", async () => {
  const { client, fetchFn, sleeps } = withDeadline([server503(), json({})], 100_000, { now: 99_800 }); // 200 ms left, the wait is 500 ms
  await expect(client.listCustomFields("contact")).rejects.toMatchObject({ status: 503 });
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(sleeps).toEqual([]);
});

test("after the deadline a network error is not retried", async () => {
  const { client, fetchFn } = withDeadline([new TypeError("fetch failed"), json({})], 100_000, { now: 100_001 });
  await expect(client.listCustomFields("contact")).rejects.toMatchObject({ status: 0 });
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

// Ruling 51: a status 0 failure says whether the call may be made again. The drivers cut the batch off only for those.
test("a call lost after it was sent is repeatable when repeating gives the same result (a read, an upsert) and not when it makes a record", async () => {
  const lost = () => [new TypeError("fetch failed")];
  const read = withDeadline(lost(), 100_000, { now: 100_001 });
  await expect(read.client.listCustomFields("contact")).rejects.toMatchObject({ status: 0, repeatable: true });
  const upsert = withDeadline(lost(), 100_000, { now: 100_001 });
  await expect(upsert.client.upsertContact({ email: "a@x.com" })).rejects.toMatchObject({ status: 0, repeatable: true });
  const create = withDeadline(lost(), 100_000, { now: 100_001 });
  await expect(create.client.createCustomField({ name: "Plan", dataType: "TEXT", model: "contact" })).rejects.toMatchObject({ status: 0, repeatable: false });
  const task = withDeadline(lost(), 100_000, { now: 100_001 });
  await expect(task.client.createTask("c1", { title: "Call", dueDate: "2026-10-08T15:00:00.000Z", completed: false })).rejects.toMatchObject({ status: 0, repeatable: false });
});

test("a call that was never sent is repeatable, a create included", async () => {
  const create = withDeadline([], 100_000, { now: 105_000 });
  await expect(create.client.createCustomField({ name: "Plan", dataType: "TEXT", model: "contact" })).rejects.toMatchObject({ status: 0, repeatable: true });
  expect(create.fetchFn).not.toHaveBeenCalled();
});

test("other failures are not repeatable: an HTTP error answer, and a network error with no deadline set", async () => {
  const refused = withDeadline([new Response("{}", { status: 422 })], 100_000, { now: 0 });
  await expect(refused.client.listCustomFields("contact")).rejects.toMatchObject({ status: 422, repeatable: false });
  const { client } = setup([new TypeError("x"), new TypeError("x"), new TypeError("x"), new TypeError("x")]);
  await expect(client.createCustomField({ name: "Plan", dataType: "TEXT", model: "contact" })).rejects.toMatchObject({ status: 0, repeatable: false });
});

test("a call may run until 5 s past the deadline: its timeout is the shorter of 20 s and the time left until then", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const clock = { now: 0 };
  const { client } = withDeadline([], 100_000, clock);
  await client.listCustomFields("contact"); // far from the deadline
  clock.now = 80_000;
  await client.listCustomFields("contact"); // 25 s to the end of the grace: the 20 s limit still applies
  clock.now = 90_000;
  await client.listCustomFields("contact"); // 15 s to the end of the grace (10 s to the deadline)
  clock.now = 99_000;
  await client.listCustomFields("contact"); // 6 s (1 s to the deadline)
  clock.now = 104_000;
  await client.listCustomFields("contact"); // past the deadline, 1 s of grace left
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([20_000, 20_000, 15_000, 6_000, 1_000]);
});

test("a call that would start after the end of the grace is not sent, and says so", async () => {
  const { client, fetchFn } = withDeadline([], 100_000, { now: 105_000 });
  await expect(client.listCustomFields("contact")).rejects.toMatchObject({ status: 0 });
  expect(fetchFn).not.toHaveBeenCalled();
});

test("without a deadline nothing changes: 20 s per call, retries as before", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const { client, fetchFn } = setup([server503(), json({})]);
  await client.listCustomFields("contact");
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([20_000, 20_000]);
});
