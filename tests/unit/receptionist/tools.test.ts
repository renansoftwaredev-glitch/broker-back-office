import { describe, expect, it, vi } from "vitest";
import {
  ADDRESS_FIELD,
  bookRefusal,
  depositService,
  DRY_RUN,
  executorsFor,
  feeService,
  fieldForbidden,
  fieldRefusal,
  LIMITS,
  modelValueProblem,
  resolveService,
  runTool,
  textingFor,
  textRefusal,
  toolCall,
  toolDefs,
  transferRefusal,
  verifiedFor,
  visitService,
  workflowRefusal,
  type ToolRequest,
  type ToolSession,
} from "@/lib/receptionist/tools";
import type { ScopedDb } from "@/lib/sync/scoped-db";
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
  it("m5 (EN547): find_times takes only a real calendar day: an impossible date is refused before anything runs", () => {
    for (const day of ["2026-02-28", "2028-02-29", "2026-04-30", "2026-12-31"])
      expect(toolCall("find_times", { from_day: day }), day).toEqual({ name: "find_times", input: { from_day: day } });
    for (const day of ["2026-02-30", "2027-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-1-5", "tomorrow"]) expect(toolCall("find_times", { from_day: day }), day).toBeNull();
  });
  it("the model is shown only the tools this client allows, in a fixed order, as plain JSON Schema", () => {
    const all = toolDefs({ transfer: true, texts: true, fields: ["contact.first_name"], workflows: [{ id: 7, name: "Estimate follow-up" }] });
    expect(all.map((t) => t.name)).toEqual(["find_times", "book", "transfer", "take_message", "text_link", "collect", "set_field", "start_workflow", "end_call", "note_gap"]);
    expect(toolDefs({ transfer: false, texts: false, fields: [], workflows: [] }).map((t) => t.name)).toEqual(["find_times", "book", "take_message", "collect", "end_call", "note_gap"]);
    const book = all.find((t) => t.name === "book")!;
    expect(book.input_schema).toEqual({ type: "object", properties: { choice: { type: "integer", minimum: 1, maximum: 3 } }, required: ["choice"], additionalProperties: false });
    expect(all.every((t) => !("$schema" in t.input_schema) && t.description.length > 0)).toBe(true);
  });
  it("C312: set_field shows the client's own field keys and start_workflow its workflows, never one invented; never a field code takes or no write may touch", () => {
    const defs = toolDefs({
      transfer: true,
      texts: false,
      fields: ["contact.first_name", "contact.equipment_brand", ADDRESS_FIELD, "contact.email", "contact.membership_status"],
      workflows: [{ id: 7, name: "Estimate follow-up" }, { id: 9, name: "New lead\nwelcome <b>" }],
    });
    const field = defs.find((t) => t.name === "set_field")!;
    expect(field.input_schema).toEqual({
      type: "object",
      properties: { key: { type: "string", enum: ["contact.first_name", "contact.equipment_brand"] }, value: { type: "string", minLength: 1, maxLength: 300 } },
      required: ["key", "value"],
      additionalProperties: false,
    });
    const workflow = defs.find((t) => t.name === "start_workflow")!;
    expect(workflow.input_schema).toMatchObject({ properties: { id: { enum: [7, 9] } }, required: ["id"], additionalProperties: false });
    // the names are data in the description: one line each, no markup
    expect(workflow.description).toContain('{"id":7,"name":"Estimate follow-up"}');
    expect(workflow.description).toContain('{"id":9,"name":"New lead welcome b"}');
    // m5 (EN541): bidi and zero-width characters (\p{Cf}) are taken out of the names too
    const hostile = toolDefs({ transfer: true, texts: false, fields: [], workflows: [{ id: 3, name: "Est‮imate​ follow⁦-up﻿" }] });
    expect(hostile.find((t) => t.name === "start_workflow")!.description).toContain('{"id":3,"name":"Estimate follow-up"}');
    expect(hostile.find((t) => t.name === "start_workflow")!.description).not.toMatch(/\p{Cf}/u);
    // a list with nothing the model may write shows no set_field at all
    expect(toolDefs({ transfer: true, texts: false, fields: [ADDRESS_FIELD, "contact.tags"], workflows: [] }).map((t) => t.name)).not.toContain("set_field");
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
  it("RXb-2 (§10.8): texting is allowed only for a verified caller whose contact's phone is the call's From, on a number whose campaign lists phone-call sign-ups", () => {
    const p = { callerVerified: true, from: "+13125550111", contactPhone: "+13125550111", optinListed: true };
    expect(textingFor(p)).toBe(true);
    expect(textingFor({ ...p, optinListed: false })).toBe(false); // text_optin_listed off: no text is offered
    expect(textingFor({ ...p, callerVerified: false })).toBe(false); // not exactly TN-Validation-Passed-A
    expect(textingFor({ ...p, contactPhone: "+13125550199" })).toBe(false); // the contact's phone is not the call's From
    expect(textingFor({ ...p, from: null, contactPhone: null })).toBe(false); // withheld
  });
  it("set_field: a listed field, never email, consent, DND, owner or tags; an existing contact only for a verified caller (I3)", () => {
    const all = ["contact.first_name", ADDRESS_FIELD, "contact.email", "contact.tags", "contact.consent", "contact.dnd", "contact.owner"];
    const p = { fields: all, contact: true, existed: false, verified: false, notMe: false };
    expect(fieldRefusal("first_name", p)).toBeNull();
    expect(fieldRefusal("contact.last_name", p)).toBe("not_allowed");
    for (const key of ["contact.email", "email", "contact.tags", "contact.consent", "contact.dnd", "contact.owner"]) expect(fieldRefusal(key, p), key).toBe("not_allowed");
    // §8.7: the address is code's to take (collect), never the model's
    expect(fieldRefusal(ADDRESS_FIELD, p)).toBe("not_allowed");
    expect(fieldRefusal(ADDRESS_FIELD, { ...p, byCode: true })).toBeNull();
    expect(fieldRefusal(ADDRESS_FIELD, { ...p, fields: ["contact.first_name"], byCode: true })).toBe("not_allowed");
    expect(fieldRefusal("contact.first_name", { ...p, contact: false })).toBe("no_contact");
    expect(fieldRefusal("contact.first_name", { ...p, notMe: true })).toBe("not_me");
    expect(fieldRefusal("contact.first_name", { ...p, existed: true })).toBe("unverified");
    expect(fieldRefusal("contact.first_name", { ...p, existed: true, verified: true })).toBeNull();
    expect(fieldRefusal(ADDRESS_FIELD, { ...p, existed: true, byCode: true })).toBe("unverified");
  });
  it("the fields no write may touch, as the database's private.receptionist_field_forbidden: every core column but the names, and consent, DND, owner and stage keys", () => {
    const forbidden = ["address_street", "do_not_call", "lifecycle_stage", "opt_in_texts", "owner", "sms_dnd", "website", "email", "phone", "owner_user_id", "tags",
      "membership_status", "marketing_consent", "custom", "client_id"];
    for (const key of forbidden) expect(fieldForbidden(`contact.${key}`), key).toBe(true);
    // m6 (EN541): more ways of naming a consent or DND field; the integration suite checks the database's list says the same (parity)
    for (const key of ["donotcall", "do_not_text", "dnc_list", "no_texts", "no_calls", "no_email", "sms_permission", "stop", "texts_stopped", "unsub", "newsletter_subscribed"])
      expect(fieldForbidden(`contact.${key}`), key).toBe(true);
    for (const key of ["notes", "nonprofit_name", "stopwatch", "no_of_units", "permit_number"]) expect(fieldForbidden(`contact.${key}`), key).toBe(false);
    for (const key of ["first_name", "last_name", "optional_notes", "owner_or_renter", "service_address", "equipment_brand"]) expect(fieldForbidden(`contact.${key}`), key).toBe(false);
    for (const key of ["opportunity.name", "contact.Bad", "contact.", "first_name"]) expect(fieldForbidden(key), key).toBe(true);
  });
  it("a value the model wrote never holds a masked number or a run of 3 digits: it never heard one (§8.7)", () => {
    for (const value of ["Gate code [number]", "unit 4521", "415-555"]) expect(modelValueProblem(value), value).toBe(true);
    for (const value of ["Maria", "unit 12B", "2 dogs"]) expect(modelValueProblem(value), value).toBe(false);
  });
  it("start_workflow: a listed workflow on a contact; an unverified caller's start on an existing contact goes to the database, which notes it", () => {
    const p = { workflows: [7], contact: true, notMe: false };
    expect(workflowRefusal(7, p)).toBeNull();
    expect(workflowRefusal(8, p)).toBe("not_allowed");
    expect(workflowRefusal(7, { ...p, contact: false })).toBe("no_contact");
    expect(workflowRefusal(7, { ...p, notMe: true })).toBe("not_me");
  });
  it("§10.10 (NI2): caller ID verifies the contact only when Twilio attested the call and the contact's phone is the caller's number", () => {
    expect(verifiedFor({ callerVerified: true, from: "+13125550111", contactPhone: "+13125550111" })).toBe(true);
    expect(verifiedFor({ callerVerified: false, from: "+13125550111", contactPhone: "+13125550111" })).toBe(false);
    expect(verifiedFor({ callerVerified: true, from: "+13125550111", contactPhone: "+13125550199" })).toBe(false); // a contact found by a typed number
    expect(verifiedFor({ callerVerified: true, from: null, contactPhone: null })).toBe(false); // withheld
    expect(verifiedFor({ callerVerified: true, from: "+13125550111", contactPhone: null })).toBe(false);
  });
});

// a scopedDb stand-in: field_definitions rows by their columns, and each rpc recorded with what it answers
function fakeDb(o: { defs?: Record<string, unknown>[]; answer?: (name: string) => { data: unknown; error: { code: string } | null } } = {}) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const reads: string[] = [];
  const query = (rows: Record<string, unknown>[]): unknown => ({
    eq: (column: string, value: unknown) => query(rows.filter((row) => row[column] === value)),
    then: (resolve: (r: { data: unknown; error: null }) => unknown) => resolve({ data: rows, error: null }),
  });
  const db = {
    select: (table: string) => {
      reads.push(table);
      return query(table === "field_definitions" ? (o.defs ?? []) : []);
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      return o.answer?.(name) ?? { data: name === "receptionist_field_set" ? "set" : "started", error: null };
    },
  };
  return { db: db as unknown as ScopedDb, rpcs, reads };
}

// Task DS-3 (demo spec §4.4): the live message, through its definer with the session, its generation and what code carried
describe("visitService (DS-8 round 3, EN831)", () => {
  it("the one service a visit line names (every word of its name), else the first that books by voice, else none", () => {
    const services = context().services; // Furnace tune-up (1), Install estimate (2), New system install (3, a deposit)
    expect(visitService(services, "I need a furnace tune-up, can someone come out?")?.id).toBe(1);
    expect(visitService(services, "Can someone come out for an install estimate?")?.id).toBe(2);
    expect(visitService(services, "Can someone come out for a new system install?")?.id).toBe(3); // named: its deposit is the brain's to refuse
    expect(visitService(services, "Can someone come out?")?.id).toBe(1);
    expect(visitService(services, "a furnace tune-up and an install estimate")?.id).toBe(1); // two named: the first that books
    expect(visitService([services[2]!], "Can someone come out?")).toBeNull();
    expect(visitService([], "Can someone come out?")).toBeNull();
  });
});

describe("the live take_message", () => {
  const live = (db: ScopedDb): ToolSession => ({ kind: "live", clientId: 1, sessionId: "s-1", gen: 2, db, zone: "America/Chicago", now: new Date("2026-11-02T15:00:00Z") });
  it("calls receptionist_message_take with the session, the generation and the carried value (null when none)", async () => {
    const { db, rpcs } = fakeDb({ answer: () => ({ data: 41, error: null }) });
    await expect(runTool({ name: "take_message", input: {}, value: "12 Main Street" }, live(db))).resolves.toEqual({ ok: true });
    await expect(runTool({ name: "take_message", input: {} }, live(db))).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([
      { name: "receptionist_message_take", args: { p_session: "s-1", p_gen: 2, p_value: "12 Main Street" } },
      { name: "receptionist_message_take", args: { p_session: "s-1", p_gen: 2, p_value: null } },
    ]);
  });
  it("a refusal is the database's code, or db_error, so the brain says the trouble line", async () => {
    await expect(runTool({ name: "take_message", input: {} }, live(fakeDb({ answer: () => ({ data: null, error: { code: "RC023" } }) }).db))).resolves.toEqual({ ok: false, code: "RC023" });
    await expect(runTool({ name: "take_message", input: {} }, live(fakeDb({ answer: () => ({ data: null, error: { code: "DM003" } }) }).db))).resolves.toEqual({ ok: false, code: "db_error" });
  });
});

describe("the executors: dry run or live, from the session's kind only (I15)", () => {
  const session = (kind: ToolSession["kind"]): ToolSession => ({ kind, clientId: 1, sessionId: "s", gen: 2, db: fakeDb().db, zone: "America/Chicago", now: new Date("2026-11-02T15:00:00Z") });
  it("a test session gets the dry run; a live one never does", async () => {
    expect(executorsFor("test_text")).toBe(DRY_RUN);
    expect(executorsFor("test_call")).toBe(DRY_RUN);
    expect(executorsFor("live")).not.toBe(DRY_RUN);
    for (const execute of Object.values(executorsFor("live"))) expect(Object.values(DRY_RUN)).not.toContain(execute);
    // m5: any other kind gets no executors at all, never the dry run's "booked" and "sent"
    expect(executorsFor("bogus" as ToolSession["kind"])).toEqual({});
    await expect(runTool({ name: "book", input: { choice: 1 } }, session("bogus" as ToolSession["kind"]))).resolves.toEqual({ ok: false, code: "unavailable" });
  });
  it("a test session's tools touch nothing: the dry run's booked and sent", async () => {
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
  it("RXb-3, RXc-2, RXb-1, RXb-2, DS-3: live sessions gain set_field, start_workflow, note_gap, find_times, book, text_link and take_message; collect is code's own (the address saves as set_field, the keypad number waits in memory)", () => {
    expect(Object.keys(executorsFor("live")).sort()).toEqual(["book", "find_times", "note_gap", "set_field", "start_workflow", "take_message", "text_link"]);
    expect(Object.keys(DRY_RUN)).not.toContain("collect");
  });
});

describe("the live set_field and start_workflow (RXb-3): checked in code first, then the database's definers decide", () => {
  const session = (db: ScopedDb): ToolSession => ({ kind: "live", clientId: 1, sessionId: "s-1", gen: 2, db, zone: "America/Chicago", now: new Date("2026-11-02T15:00:00Z") });
  const defs = [
    { object: "contact", key: "equipment_brand", type: "dropdown", options: ["Trane", "Carrier"], required: true },
    { object: "contact", key: "qualified", type: "boolean", options: null, required: false },
    { object: "contact", key: "gate_note", type: "text", options: null, required: false },
    { object: "contact", key: "monthly_dues", type: "money", options: null, required: false },
    { object: "contact", key: "birthday", type: "date", options: null, required: false },
    { object: "contact", key: "service_address", type: "text", options: null, required: false },
  ];
  const set = (key: string, value: string): ToolRequest => ({ name: "set_field", input: { key, value } });

  it("a name, a choice, a yes or no and text go to receptionist_field_set in their stored form, with the session and its generation (C288)", async () => {
    const { db, rpcs } = fakeDb({ defs });
    const sent: [string, string][] = [["first_name", " Núñez "], ["contact.last_name", "O'Brien-Lee"], ["contact.equipment_brand", "Carrier"], ["contact.qualified", "true"],
      ["contact.gate_note", "Blue gate, side door"], ["contact.first_name", "Mary Ann"]];
    for (const [key, value] of sent) await expect(runTool(set(key, value), session(db)), key).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([
      { name: "receptionist_field_set", args: { p_session: "s-1", p_gen: 2, p_key: "contact.first_name", p_value: "Núñez" } },
      { name: "receptionist_field_set", args: { p_session: "s-1", p_gen: 2, p_key: "contact.last_name", p_value: "O'Brien-Lee" } },
      { name: "receptionist_field_set", args: { p_session: "s-1", p_gen: 2, p_key: "contact.equipment_brand", p_value: "Carrier" } },
      { name: "receptionist_field_set", args: { p_session: "s-1", p_gen: 2, p_key: "contact.qualified", p_value: true } },
      { name: "receptionist_field_set", args: { p_session: "s-1", p_gen: 2, p_key: "contact.gate_note", p_value: "Blue gate, side door" } },
      { name: "receptionist_field_set", args: { p_session: "s-1", p_gen: 2, p_key: "contact.first_name", p_value: "Mary Ann" } },
    ]);
  });

  it("refused in code before the database: a field no write may touch, a type a voice cannot fill, a value that fails its type, a link, a masked number", async () => {
    const { db, rpcs } = fakeDb({ defs });
    const refused: [string, string, string][] = [
      ["contact.email", "a@b.co", "RC012"],
      ["contact.membership_status", "Active", "RC012"],
      ["contact.monthly_dues", "40", "RC012"],
      ["contact.birthday", "1990-01-02", "RC012"],
      ["contact.nickname", "Sam", "RC012"], // not one of the client's fields
      ["contact.first_name", "R2D2", "RC022"],
      ["contact.first_name", "evil.com", "RC022"],
      ["contact.first_name", "-Ann", "RC022"],
      ["contact.equipment_brand", "Lennox", "RC022"],
      ["contact.qualified", "maybe", "RC022"],
      ["contact.gate_note", "see acmehvac.com/gate", "RC022"],
      ["contact.gate_note", "code [number]", "RC022"],
      ["contact.gate_note", "code 4521", "RC022"],
      ["contact.gate_note", "bell\u0007", "RC022"],
    ];
    for (const [key, value, code] of refused) await expect(runTool(set(key, value), session(db)), `${key} ${value}`).resolves.toEqual({ ok: false, code });
    expect(rpcs).toEqual([]);
  });

  it("the address code took keeps its digits (§8.7: code captured it), but no link, and at most 300 characters", async () => {
    const { db, rpcs } = fakeDb({ defs });
    await expect(runTool(set(ADDRESS_FIELD, "12345 67th Ave, Apt 4"), session(db))).resolves.toEqual({ ok: true });
    expect(rpcs.at(-1)?.args).toMatchObject({ p_key: ADDRESS_FIELD, p_value: "12345 67th Ave, Apt 4" });
    await expect(runTool(set(ADDRESS_FIELD, "12 Main St, www.evil.com"), session(db))).resolves.toEqual({ ok: false, code: "RC022" });
    await expect(runTool(set(ADDRESS_FIELD, "a".repeat(301)), session(db))).resolves.toEqual({ ok: false, code: "RC022" });
    expect(rpcs).toHaveLength(1);
  });

  it("the database's answer: its code when it refuses (a stale generation, an unverified caller); any other failure is db_error", async () => {
    for (const code of ["RC021", "RC023", "RC012", "RC022", "CR020"]) {
      const { db } = fakeDb({ defs, answer: () => ({ data: null, error: { code } }) });
      await expect(runTool(set("contact.first_name", "Ana"), session(db)), code).resolves.toEqual({ ok: false, code });
    }
    const { db } = fakeDb({ defs, answer: () => ({ data: null, error: { code: "08006" } }) });
    await expect(runTool(set("contact.first_name", "Ana"), session(db))).resolves.toEqual({ ok: false, code: "db_error" });
    await expect(runTool({ name: "start_workflow", input: { id: 7 } }, session(db))).resolves.toEqual({ ok: false, code: "db_error" });
  });

  it("start_workflow asks receptionist_workflow_start with the session, its generation and the workflow; nothing else", async () => {
    const { db, rpcs, reads } = fakeDb();
    await expect(runTool({ name: "start_workflow", input: { id: 7 } }, session(db))).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([{ name: "receptionist_workflow_start", args: { p_session: "s-1", p_gen: 2, p_workflow_id: 7 } }]);
    expect(reads).toEqual([]);
    for (const code of ["RC013", "WF004", "RC021", "RC023"]) {
      const refused = fakeDb({ answer: () => ({ data: null, error: { code } }) });
      await expect(runTool({ name: "start_workflow", input: { id: 8 } }, session(refused.db)), code).resolves.toEqual({ ok: false, code });
    }
  });

  it("a test session's set_field and start_workflow touch nothing", async () => {
    const { db, rpcs, reads } = fakeDb({ defs });
    const test: ToolSession = { ...session(db), kind: "test_call" };
    await expect(runTool(set("contact.first_name", "Ana"), test)).resolves.toEqual({ ok: true });
    await expect(runTool({ name: "start_workflow", input: { id: 7 } }, test)).resolves.toEqual({ ok: true });
    expect([...rpcs, ...reads]).toEqual([]);
  });
});

// Task RXc-2 (spec §8.4 note_gap, §8.6): the live note_gap writes through the one gap writer (masked again), with the session's scopedDb and
// its socket's generation; a refusal comes back as its code (the brain hands over, or says nothing for a quiet gap); a test call writes none.
describe("the live note_gap (RXc-2)", () => {
  const fake = (error: { code: string } | null = null) => {
    const rpc = vi.fn(async () => ({ data: error ? null : 4, error }));
    return { rpc, db: { rpc } as unknown as ScopedDb };
  };
  const session = (db: ScopedDb, kind: ToolSession["kind"] = "live"): ToolSession => ({ kind, clientId: 1, sessionId: "s-1", gen: 2, db, zone: "America/Chicago", now: new Date("2026-11-02T15:00:00Z") });
  const gap: ToolRequest = { name: "note_gap", input: { question: "Do you fix boilers? Call 415 555 1234" } };

  it("notes the question, masked, with the session and its generation", async () => {
    const { rpc, db } = fake();
    await expect(runTool(gap, session(db))).resolves.toEqual({ ok: true });
    expect(rpc.mock.calls).toEqual([["receptionist_gap_add", { p_source: "voice", p_question: "Do you fix boilers? Call [number]", p_session: "s-1", p_gen: 2, p_message_id: null }]]);
  });
  it("a refusal comes back as its code; a test call notes nothing", async () => {
    await expect(runTool(gap, session(fake({ code: "RC023" }).db))).resolves.toEqual({ ok: false, code: "RC023" });
    await expect(runTool(gap, session(fake({ code: "57014" }).db))).resolves.toEqual({ ok: false, code: "db_error" });
    const { rpc, db } = fake();
    await expect(runTool(gap, session(db, "test_call"))).resolves.toEqual({ ok: true });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the live find_times and book (RXb-1): the database's definers read the times and book, with the session and its generation", () => {
  const session = (db: ScopedDb): ToolSession => ({ kind: "live", clientId: 1, sessionId: "s-1", gen: 2, db, zone: "America/Chicago", now: new Date("2026-11-02T15:00:00Z") });
  const rows = [
    { calendar_id: 4, starts_at: "2026-11-03T15:00:00+00:00", service_id: 1, fee: true, address: false },
    { calendar_id: 4, starts_at: "2026-11-03T18:00:00+00:00", service_id: 1, fee: true, address: false },
    { calendar_id: 5, starts_at: "2026-11-04T15:00:00+00:00", service_id: null, fee: false, address: true },
  ];
  const slot = { start: "2026-11-03T15:00:00.000Z", serviceId: 1, calendarId: 4, fee: true, address: false };

  it("find_times asks receptionist_find_times for the service named and the day asked; the times come back with their calendar, as code reads them", async () => {
    const { db, rpcs, reads } = fakeDb({ answer: () => ({ data: rows, error: null }) });
    await expect(runTool({ name: "find_times", input: { from_day: "2026-11-09" }, serviceId: 1 }, session(db))).resolves.toEqual({
      ok: true,
      // C345: the third is on a customer-address calendar
      slots: [slot, { start: "2026-11-03T18:00:00.000Z", serviceId: 1, calendarId: 4, fee: true, address: false },
              { start: "2026-11-04T15:00:00.000Z", serviceId: null, calendarId: 5, fee: false, address: true }],
    });
    await runTool({ name: "find_times", input: {} }, session(db));
    expect(rpcs).toEqual([
      { name: "receptionist_find_times", args: { p_session: "s-1", p_gen: 2, p_service: 1, p_from_day: "2026-11-09" } },
      { name: "receptionist_find_times", args: { p_session: "s-1", p_gen: 2, p_service: null, p_from_day: null } },
    ]);
    expect(reads).toEqual([]);
    // never more than three, whatever comes back
    const many = fakeDb({ answer: () => ({ data: [...rows, ...rows], error: null }) });
    expect(((await runTool({ name: "find_times", input: {} }, session(many.db))) as { slots: unknown[] }).slots).toHaveLength(3);
  });

  it("find_times: the database's code when it refuses (a stale generation, a funding client, a service not offered), else db_error", async () => {
    for (const code of ["RC023", "RC001", "BK008"]) {
      const { db } = fakeDb({ answer: () => ({ data: null, error: { code } }) });
      await expect(runTool({ name: "find_times", input: {} }, session(db)), code).resolves.toEqual({ ok: false, code });
    }
    const { db } = fakeDb({ answer: () => ({ data: null, error: { code: "57014" } }) });
    await expect(runTool({ name: "find_times", input: {} }, session(db))).resolves.toEqual({ ok: false, code: "db_error" });
  });

  it("book asks receptionist_book for the slot code read back, with the keypad number (a call with no contact, C312) and the caller's address (C334)", async () => {
    const { db, rpcs } = fakeDb({ answer: () => ({ data: 77, error: null }) });
    await expect(runTool({ name: "book", input: { choice: 1 }, slot, value: "+14155551234", address: "12 Main St" }, session(db))).resolves.toEqual({ ok: true });
    await expect(runTool({ name: "book", input: { choice: 2 }, slot: { ...slot, serviceId: null } }, session(db))).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([
      { name: "receptionist_book", args: { p_session: "s-1", p_gen: 2, p_calendar: 4, p_starts_at: slot.start, p_service: 1, p_phone: "+14155551234", p_address: "12 Main St" } },
      { name: "receptionist_book", args: { p_session: "s-1", p_gen: 2, p_calendar: 4, p_starts_at: slot.start, p_service: null, p_phone: null, p_address: null } },
    ]);
  });

  it("book needs a slot a live find_times read (its calendar): a dry run's time, or none, books nothing", async () => {
    const { db, rpcs } = fakeDb({ answer: () => ({ data: 77, error: null }) });
    await expect(runTool({ name: "book", input: { choice: 1 } }, session(db))).resolves.toEqual({ ok: false, code: "slot" });
    await expect(runTool({ name: "book", input: { choice: 1 }, slot: { start: slot.start, serviceId: 1 } }, session(db))).resolves.toEqual({ ok: false, code: "slot" });
    expect(rpcs).toEqual([]);
  });

  it("book: the database's code when it refuses or the time was taken, else db_error; the brain then hands over to a message", async () => {
    for (const code of ["RC001", "RC021", "RC022", "RC023", "RC024", "RC025", "RC026", "RC030", "BK001", "BK005", "BK008", "CR020"]) {
      const { db } = fakeDb({ answer: () => ({ data: null, error: { code } }) });
      await expect(runTool({ name: "book", input: { choice: 1 }, slot }, session(db)), code).resolves.toEqual({ ok: false, code });
    }
    const { db } = fakeDb({ answer: () => ({ data: null, error: { code: "40P01" } }) });
    await expect(runTool({ name: "book", input: { choice: 1 }, slot }, session(db))).resolves.toEqual({ ok: false, code: "db_error" });
  });

  it("a test session's find_times and book touch nothing", async () => {
    const { db, rpcs } = fakeDb({ answer: () => ({ data: rows, error: null }) });
    const test: ToolSession = { ...session(db), kind: "test_text" };
    await expect(runTool({ name: "find_times", input: {} }, test)).resolves.toMatchObject({ ok: true });
    await expect(runTool({ name: "book", input: { choice: 1 }, slot }, test)).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([]);
  });
});
