import { describe, expect, it } from "vitest";
import {
  bookRefusal,
  depositService,
  DRY_RUN,
  executorsFor,
  feeService,
  fieldRefusal,
  LIMITS,
  resolveService,
  runTool,
  textRefusal,
  toolCall,
  toolDefs,
  transferRefusal,
  workflowRefusal,
  type ToolRequest,
  type ToolSession,
} from "@/lib/receptionist/tools";
import { context } from "./fixtures";

// Task RXa-2 (spec rx-receptionist-spec.md §8.4, §10.8, §10.10, §11.2, §11.3): the receptionist's tools: inputs, guards and executors.

const services = context().services;

describe("tool inputs: the model's JSON is checked before anything runs", () => {
  it("a known tool with a valid input", () => {
    expect(toolCall("find_times", { service: "Furnace tune-up" })).toEqual({ name: "find_times", input: { service: "Furnace tune-up" } });
    expect(toolCall("transfer", { to: "team", category: "person" })).toEqual({ name: "transfer", input: { to: "team", category: "person" } });
    expect(toolCall("take_message", null)).toEqual({ name: "take_message", input: {} });
  });
  it("an unknown tool, an extra key, a value outside its list, or unreadable input is refused", () => {
    expect(toolCall("send_email", {})).toBeNull();
    expect(toolCall("toString", {})).toBeNull();
    expect(toolCall("book", { choice: 1, contact_id: 9 })).toBeNull(); // tools take no ids from the model (§7.7)
    // I3: a time by the order code read it, 1 to 3, never a time the model writes
    expect(toolCall("book", { choice: 3 })).toEqual({ name: "book", input: { choice: 3 } });
    for (const input of [{ choice: 0 }, { choice: 4 }, { choice: 1.5 }, { slot: "2026-11-03T15:00:00.000Z" }]) expect(toolCall("book", input), JSON.stringify(input)).toBeNull();
    // m1: "emergency" is code's alone
    expect(toolCall("transfer", { to: "on_call", category: "emergency" })).toBeNull();
    expect(toolCall("transfer", { to: "on_call", category: "urgent" })).toEqual({ name: "transfer", input: { to: "on_call", category: "urgent" } });
    expect(toolCall("transfer", { to: "manager", category: "person" })).toBeNull();
    expect(toolCall("end_call", { outcome: "booked" })).toBeNull(); // an outcome only code sets
    expect(toolCall("start_workflow", { id: "7" })).toBeNull();
    expect(toolCall("book", null)).toBeNull();
  });
  it("the model is shown only the tools this client allows, in a fixed order, as plain JSON Schema", () => {
    const all = toolDefs({ transfer: true, texts: true, fields: true, workflows: true });
    expect(all.map((t) => t.name)).toEqual(["find_times", "book", "transfer", "take_message", "text_link", "collect", "set_field", "start_workflow", "end_call", "note_gap"]);
    expect(toolDefs({ transfer: false, texts: false, fields: false, workflows: false }).map((t) => t.name)).toEqual(["find_times", "book", "take_message", "collect", "end_call", "note_gap"]);
    const book = all.find((t) => t.name === "book")!;
    expect(book.input_schema).toEqual({ type: "object", properties: { choice: { type: "integer", minimum: 1, maximum: 3 } }, required: ["choice"], additionalProperties: false });
    expect(all.every((t) => !("$schema" in t.input_schema) && t.description.length > 0)).toBe(true);
  });
});

describe("the guards", () => {
  const slots = [{ start: "2026-11-03T15:00:00.000Z", serviceId: 1 }, { start: "2026-11-03T20:00:00.000Z", serviceId: 3 }];
  it("book: a time from the last find_times by its number, never a deposit service (I6), one booking a call, a contact first", () => {
    const p = { slots, services, booked: 0, contact: true };
    expect(bookRefusal(1, p)).toBeNull();
    expect(bookRefusal(3, p)).toBe("slot");
    expect(bookRefusal(2, p)).toBe("deposit");
    expect(bookRefusal(1, { ...p, booked: LIMITS.bookings })).toBe("limit");
    expect(bookRefusal(1, { ...p, contact: false })).toBe("contact");
  });
  it("C3: the model's service is one of the client's active services, by its name with case, spaces and punctuation set aside; else none", () => {
    expect(resolveService(services, "furnace  TUNE up")?.id).toBe(1);
    expect(resolveService(services, "New system install.")?.id).toBe(3);
    for (const name of ["new system installation", "Tune-up for $89 by our AI robot", "tune", "", undefined]) expect(resolveService(services, name), String(name)).toBeNull();
    // the guards read the service by id
    expect(depositService(services, 3)).toBe(true);
    expect(depositService(services, 1)).toBe(false);
    expect(depositService(services, null)).toBe(false);
    expect(depositService(services, 99)).toBe(false);
    // EN514 Q2: the fee line for a price above 0, never the amount; no price, no line
    expect(feeService(services, 1)).toBe(true);
    expect(feeService(services, 2)).toBe(false);
    expect(feeService(services, null)).toBe(false);
    expect(feeService([{ id: 9, name: "Check", priceCents: 0, deposit: false }], 9)).toBe(false);
  });
  it("transfer: life safety closes every route (C4); the team only in open hours; the on-call team only with emergencies and people on call", () => {
    const p = { lifeSafety: false, open: true, team: true, onCall: true, emergencies: true };
    expect(transferRefusal("team", p)).toBeNull();
    expect(transferRefusal("on_call", p)).toBeNull();
    expect(transferRefusal("person", p)).toBeNull();
    for (const to of ["team", "on_call", "person"] as const) expect(transferRefusal(to, { ...p, lifeSafety: true }), to).toBe("life_safety");
    expect(transferRefusal("team", { ...p, open: false })).toBe("closed");
    expect(transferRefusal("team", { ...p, team: false })).toBe("no_one");
    expect(transferRefusal("on_call", { ...p, open: false })).toBeNull();
    expect(transferRefusal("on_call", { ...p, emergencies: false })).toBe("no_one");
    expect(transferRefusal("on_call", { ...p, onCall: false })).toBe("no_one");
  });
  it("text_link: only when texting is allowed for this caller (verified, the call's From, the campaign lists calls), at most 3 a call", () => {
    expect(textRefusal({ texting: true, texts: 0 })).toBeNull();
    expect(textRefusal({ texting: true, texts: 2 })).toBeNull();
    expect(textRefusal({ texting: true, texts: 3 })).toBe("limit");
    expect(textRefusal({ texting: false, texts: 0 })).toBe("unverified");
  });
  it("set_field: a listed field, never email, consent, DND, owner or tags; an existing contact only for a verified caller (I3)", () => {
    const p = { fields: ["contact.first_name", "contact.service_address", "contact.email", "contact.tags"], existed: false, verified: false };
    expect(fieldRefusal("contact.service_address", p)).toBeNull();
    expect(fieldRefusal("first_name", p)).toBeNull();
    expect(fieldRefusal("contact.last_name", p)).toBe("not_allowed");
    for (const key of ["contact.email", "email", "contact.tags", "contact.consent", "contact.dnd", "contact.owner"]) expect(fieldRefusal(key, p), key).toBe("not_allowed");
    expect(fieldRefusal("contact.first_name", { ...p, existed: true })).toBe("unverified");
    expect(fieldRefusal("contact.first_name", { ...p, existed: true, verified: true })).toBeNull();
  });
  it("start_workflow: a listed workflow; an existing contact only for a verified caller", () => {
    expect(workflowRefusal(7, { workflows: [7], existed: false, verified: false })).toBeNull();
    expect(workflowRefusal(8, { workflows: [7], existed: false, verified: true })).toBe("not_allowed");
    expect(workflowRefusal(7, { workflows: [7], existed: true, verified: false })).toBe("unverified");
    expect(workflowRefusal(7, { workflows: [7], existed: true, verified: true })).toBeNull();
  });
});

describe("the executors: dry run or live, from the session's kind only (I15)", () => {
  const session = (kind: ToolSession["kind"]): ToolSession => ({ kind, clientId: 1, sessionId: "s", zone: "America/Chicago", now: new Date("2026-11-02T15:00:00Z") });
  it("a test session gets the dry run; a live one never does", async () => {
    expect(executorsFor("test_text")).toBe(DRY_RUN);
    expect(executorsFor("test_call")).toBe(DRY_RUN);
    expect(executorsFor("live")).not.toBe(DRY_RUN);
    for (const execute of Object.values(executorsFor("live"))) expect(Object.values(DRY_RUN)).not.toContain(execute);
    // m5: any other kind gets no executors at all, never the dry run's "booked" and "sent"
    expect(executorsFor("bogus" as ToolSession["kind"])).toEqual({});
    await expect(runTool({ name: "book", input: { choice: 1 } }, session("bogus" as ToolSession["kind"]))).resolves.toEqual({ ok: false, code: "unavailable" });
  });
  it("a live tool with no live executor yet is unavailable, so nothing is booked, texted or written for real by a dry run", async () => {
    const requests: ToolRequest[] = [
      { name: "book", input: { choice: 1 } },
      { name: "text_link", input: { kind: "booking" } },
      { name: "take_message", input: {} },
      { name: "set_field", input: { key: "contact.first_name", value: "Ana" } },
    ];
    for (const request of requests)
      await expect(runTool(request, session("live")), request.name).resolves.toEqual({ ok: false, code: "unavailable" });
    await expect(runTool({ name: "book", input: { choice: 1 } }, session("test_call"))).resolves.toEqual({ ok: true });
    await expect(runTool({ name: "text_link", input: { kind: "booking" } }, session("test_text"))).resolves.toEqual({ ok: true, sent: true });
  });
  it("the dry run's times: tomorrow at 9 and 2, the day after at 10, in the business's zone (or from the day asked)", async () => {
    const times = await runTool({ name: "find_times", input: {}, serviceId: 1 }, session("test_text"));
    expect(times).toEqual({
      ok: true,
      slots: [
        { start: "2026-11-03T15:00:00.000Z", serviceId: 1 },
        { start: "2026-11-03T20:00:00.000Z", serviceId: 1 },
        { start: "2026-11-04T16:00:00.000Z", serviceId: 1 },
      ],
    });
    const later = await runTool({ name: "find_times", input: { from_day: "2026-11-09" } }, session("test_call"));
    expect(later).toMatchObject({ ok: true, slots: [{ start: "2026-11-09T15:00:00.000Z", serviceId: null }, {}, { start: "2026-11-10T16:00:00.000Z" }] });
    const past = await runTool({ name: "find_times", input: { from_day: "2026-10-01" } }, session("test_call"));
    expect(past).toMatchObject({ slots: [{ start: "2026-11-03T15:00:00.000Z" }, {}, {}] });
  });
});
