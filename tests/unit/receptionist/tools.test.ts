import { describe, expect, it } from "vitest";
import {
  bookRefusal,
  depositService,
  DRY_RUN,
  executorsFor,
  feeService,
  fieldRefusal,
  LIMITS,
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
    expect(toolCall("book", { slot: "2026-11-03T15:00:00.000Z", contact_id: 9 })).toBeNull(); // tools take no ids from the model (§7.7)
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
    expect(book.input_schema).toEqual({ type: "object", properties: { slot: { type: "string", maxLength: 40 } }, required: ["slot"], additionalProperties: false });
    expect(all.every((t) => !("$schema" in t.input_schema) && t.description.length > 0)).toBe(true);
  });
});

describe("the guards", () => {
  const slots = [{ start: "2026-11-03T15:00:00.000Z", service: "Furnace tune-up" }, { start: "2026-11-03T20:00:00.000Z", service: "New system install" }];
  it("book: a slot from the last find_times, never a deposit service (I6), one booking a call, a contact first", () => {
    const p = { slots, services, booked: 0, contact: true };
    expect(bookRefusal("2026-11-03T15:00:00.000Z", p)).toBeNull();
    expect(bookRefusal("2026-11-04T15:00:00.000Z", p)).toBe("slot");
    expect(bookRefusal("2026-11-03T20:00:00.000Z", p)).toBe("deposit");
    expect(bookRefusal("2026-11-03T15:00:00.000Z", { ...p, booked: LIMITS.bookings })).toBe("limit");
    expect(bookRefusal("2026-11-03T15:00:00.000Z", { ...p, contact: false })).toBe("contact");
    expect(depositService(services, "new system INSTALL ")).toBe(true);
    expect(depositService(services, "Furnace tune-up")).toBe(false);
    expect(depositService(services, undefined)).toBe(false);
    // EN514 Q2: the fee line for a price above 0, never the amount; no price, no line
    expect(feeService(services, "Furnace tune-up")).toBe(true);
    expect(feeService(services, "Install estimate")).toBe(false);
    expect(feeService([{ id: 9, name: "Check", priceCents: 0, deposit: false }], "Check")).toBe(false);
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
  });
  it("a live tool with no live executor yet is unavailable, so nothing is booked, texted or written for real by a dry run", async () => {
    const requests: ToolRequest[] = [
      { name: "book", input: { slot: "2026-11-03T15:00:00.000Z" } },
      { name: "text_link", input: { kind: "booking" } },
      { name: "take_message", input: {} },
      { name: "set_field", input: { key: "contact.first_name", value: "Ana" } },
    ];
    for (const request of requests)
      await expect(runTool(request, session("live")), request.name).resolves.toEqual({ ok: false, code: "unavailable" });
    await expect(runTool({ name: "book", input: { slot: "2026-11-03T15:00:00.000Z" } }, session("test_call"))).resolves.toEqual({ ok: true });
    await expect(runTool({ name: "text_link", input: { kind: "booking" } }, session("test_text"))).resolves.toEqual({ ok: true, sent: true });
  });
  it("the dry run's times: tomorrow at 9 and 2, the day after at 10, in the business's zone (or from the day asked)", async () => {
    const times = await runTool({ name: "find_times", input: { service: "Furnace tune-up" } }, session("test_text"));
    expect(times).toEqual({
      ok: true,
      slots: [
        { start: "2026-11-03T15:00:00.000Z", service: "Furnace tune-up" },
        { start: "2026-11-03T20:00:00.000Z", service: "Furnace tune-up" },
        { start: "2026-11-04T16:00:00.000Z", service: "Furnace tune-up" },
      ],
    });
    const later = await runTool({ name: "find_times", input: { from_day: "2026-11-09" } }, session("test_call"));
    expect(later).toMatchObject({ ok: true, slots: [{ start: "2026-11-09T15:00:00.000Z", service: null }, {}, { start: "2026-11-10T16:00:00.000Z" }] });
    const past = await runTool({ name: "find_times", input: { from_day: "2026-10-01" } }, session("test_call"));
    expect(past).toMatchObject({ slots: [{ start: "2026-11-03T15:00:00.000Z" }, {}, {}] });
  });
});
