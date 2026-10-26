import { describe, expect, test } from "vitest";
import { actionSpec } from "@/lib/automation/catalog";
import {
  fitSubject,
  findNode,
  firstNodeId,
  GOAL_EVENTS,
  inApprovalTimeout,
  LIMITS,
  newNodeId,
  newPathId,
  newTriggerId,
  nextNodeId,
  parseDefinition,
  walkNodes,
  type WorkflowDefinition,
} from "@/lib/automation/definition";

let seq = 0;
const nid = () => `n_a${String(++seq).padStart(5, "0")}`;
const a = (kind: string, params: unknown = {}, extra: Record<string, unknown> = {}) => ({ id: nid(), type: "action", kind, params, ...extra });
const trig = (id = "t_new001", kind = "contact.created", params: unknown = {}) => ({ id, kind, params });
// A workflow with one contact.created trigger (id t_new001); `extra` overrides any top-level key.
const wf = (nodes: unknown[], extra: Record<string, unknown> = {}) => ({ schema: 1, triggers: [trig()], goals: [], nodes, ...extra });
const tag = (name = "x") => a("add_tag", { tag: name });
const ifElse = (id: string, branches: unknown[], elseNodes: unknown[] = []) => ({ id, type: "if_else", branches, else: elseNodes });
const branch = (nodes: unknown[] = [], label = "B") => ({ label, when: { all: [] }, nodes });
const errorsOf = (r: ReturnType<typeof parseDefinition>) => (r.ok ? [] : r.errors);

describe("parseDefinition", () => {
  test("a linear workflow with a wait and two actions parses strictly", () =>
    expect(
      parseDefinition(wf([a("add_tag", { tag: "new" }), { id: "n_wait01", type: "wait", wait: { kind: "duration", minutes: 15 } }, a("create_task", { title: "Call", due_in_hours: 1 })]), "strict").ok,
    ).toBe(true));

  test("settings default to contact, after_end, no stop on reply, no pause on closed days, the contact's time zone", () => {
    const r = parseDefinition(wf([]), "strict");
    expect(r.ok && r.def.settings).toEqual({ subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, timezone: "contact" });
  });

  test("settings take the values they are given and refuse unknown ones", () => {
    const set = { subject: "opportunity", reentry: "queue", stop_on_reply: true, pause_on_closed_days: true, timezone: "business" };
    const r = parseDefinition(wf([], { settings: set }), "strict");
    expect(r.ok && r.def.settings).toEqual(set);
    expect(parseDefinition(wf([], { settings: { subject: "company" } }), "draft").ok).toBe(false);
    expect(parseDefinition(wf([], { settings: { reentry: "always" } }), "draft").ok).toBe(false);
  });

  // Task 74 (GoHighLevel's workflow time zone): days and hours follow the contact's zone (the business's when the contact has none), or
  // the business's.
  test("settings.timezone defaults to contact", () => {
    const zone = (settings: unknown) => {
      const r = parseDefinition(wf([], { settings }), "draft");
      return r.ok ? r.def.settings.timezone : "refused";
    };
    expect(zone({})).toBe("contact");
    expect(zone({ timezone: "business" })).toBe("business");
    expect(zone({ timezone: "contact" })).toBe("contact");
    expect(zone({ timezone: "client" })).toBe("refused");
    expect(zone({ timezone: "America/Chicago" })).toBe("refused");
  });

  // Task 81: the workflow's sending hours and its default sender for email
  test("a send window needs at least one weekday and an end after its start", () => {
    const window = (send_window: unknown, mode: "draft" | "strict" = "strict") => parseDefinition(wf([], { settings: { send_window } }), mode);
    const weekdays = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };
    const ok = window(weekdays);
    expect(ok.ok && ok.def.settings.send_window).toEqual(weekdays);
    expect(window({ ...weekdays, weekdays: [] }).ok).toBe(false);
    expect(window({ ...weekdays, weekdays: [] }, "draft").ok).toBe(false);
    expect(errorsOf(window({ ...weekdays, weekdays: [] }))[0]?.message).toBe("Choose at least one day to send on");
    expect(window({ ...weekdays, end: "09:00" }).ok).toBe(false);
    expect(errorsOf(window({ ...weekdays, start: "17:00", end: "09:00" }))[0]?.message).toBe("The end time must be after the start time");
    expect(window({ ...weekdays, weekdays: [1, 1] }).ok).toBe(false);
    expect(window({ ...weekdays, weekdays: [7] }).ok).toBe(false);
    expect(window({ ...weekdays, start: "9:00" }).ok).toBe(false);
    expect(window({ ...weekdays, extra: true }).ok).toBe(false);
    // no window: the settings have none
    const none = parseDefinition(wf([]), "strict");
    expect(none.ok && "send_window" in none.def.settings).toBe(false);
  });

  test("the default sender is a from-name of 1 to 60 characters on one line and one reply-to address", () => {
    const sender = (value: unknown) => parseDefinition(wf([], { settings: { sender: value } }), "strict");
    const good = sender({ from_name: "Ana at Northside", reply_to: "office@northside.example" });
    expect(good.ok && good.def.settings.sender).toEqual({ from_name: "Ana at Northside", reply_to: "office@northside.example" });
    expect(sender({ from_name: "Zoë Café" }).ok).toBe(true);
    expect(sender({}).ok).toBe(true);
    expect(sender({ from_name: "" }).ok).toBe(false);
    expect(sender({ from_name: "   " }).ok).toBe(false);
    expect(sender({ from_name: "x".repeat(61) }).ok).toBe(false);
    expect(sender({ from_name: "Ana\r\nBcc: all@example.test" }).ok).toBe(false);
    expect(sender({ reply_to: "not an address" }).ok).toBe(false);
    expect(sender({ reply_to: "a@example.test, b@example.test" }).ok).toBe(false);
    expect(sender({ reply_to: "a@example.test\r\nBcc: b@example.test" }).ok).toBe(false);
    // a step's own from-name and reply-to follow the same rules
    const step = (params: unknown) => parseDefinition(wf([a("send_email", params, { purpose: "transactional" })]), "strict").ok;
    expect(step({ subject: "Hi", body: "x", from_name: "Ana", reply_to: "office@northside.example" })).toBe(true);
    expect(step({ subject: "Hi", body: "x", from_name: "Ana\nBcc: x@example.test" })).toBe(false);
    expect(step({ subject: "Hi", body: "x", reply_to: "office" })).toBe(false);
  });

  test("the else list is required, even when empty", () => {
    expect(parseDefinition(wf([{ id: "n_if0001", type: "if_else", branches: [branch([], "VIP")] }]), "draft").ok).toBe(false);
    expect(parseDefinition(wf([ifElse("n_if0001", [branch([], "VIP")])]), "draft").ok).toBe(true);
  });

  test("an if_else needs one to ten branches", () => {
    expect(parseDefinition(wf([ifElse("n_if0001", [])]), "draft").ok).toBe(false);
    expect(parseDefinition(wf([ifElse("n_if0001", Array.from({ length: LIMITS.branches }, () => branch()))]), "strict").ok).toBe(true);
    // the builder calls them paths (Task 73)
    expect(errorsOf(parseDefinition(wf([ifElse("n_if0001", [])]), "draft"))[0]?.message).toBe("An if/else needs at least one path");
    expect(errorsOf(parseDefinition(wf([ifElse("n_if0001", Array.from({ length: LIMITS.branches + 1 }, () => branch()))]), "draft"))[0]?.message).toBe("An if/else can have at most 10 paths");
  });

  // Task 73: a branch's conditions are sets joined by OR, each a list joined by AND. A branch saved before (one contact filter) is read as
  // one set of contact fields, so older drafts and versions keep their meaning.
  test("a branch's when is sets of conditions, and an older contact filter reads as one set", () => {
    const vip = { field: "tags", op: "contains", value: "vip" };
    const old = parseDefinition(wf([ifElse("n_if0001", [{ label: "VIP", when: { all: [vip] }, nodes: [] }])]), "strict");
    expect(old.ok && old.def.nodes[0]).toMatchObject({ branches: [{ when: { any: [{ all: [{ ...vip, field: "contact.tags" }] }] } }] });
    const sets = { any: [{ all: [{ field: "deal.value_cents", op: "gte", value: 500000 }] }, { all: [{ ...vip, field: "contact.tags" }] }] };
    const now = parseDefinition(wf([ifElse("n_if0001", [{ label: "Big", when: sets, nodes: [] }])]), "draft");
    expect(now.ok && now.def.nodes[0]).toMatchObject({ branches: [{ when: sets }] });
    // the condition rules hold in a draft too
    const bad = parseDefinition(wf([ifElse("n_if0001", [{ label: "Big", when: { any: [{ all: [{ field: "contact.email", op: "contains", value: "@" }] }] }, nodes: [] }])]), "draft");
    expect(bad.ok).toBe(false);
    expect(errorsOf(bad)[0]).toMatchObject({ nodeId: "n_if0001", code: "INVALID_STRUCTURE", message: "Includes works only with tags" });
    expect(parseDefinition(wf([ifElse("n_if0001", [{ label: "None", when: { any: [] }, nodes: [] }])]), "draft").ok).toBe(false);
  });

  test("a trigger's filter stays a contact filter", () => {
    expect(parseDefinition(wf([], { triggers: [{ ...trig(), filter: { all: [{ field: "tags", op: "contains", value: "vip" }] } }] }), "strict").ok).toBe(true);
    expect(parseDefinition(wf([], { triggers: [{ ...trig(), filter: { any: [{ all: [] }] } }] }), "strict").ok).toBe(false);
  });

  test("go_to max defaults to 3 and may not exceed 20", () => {
    const parse = (extra: Record<string, unknown>) => parseDefinition(wf([tag(), { id: "n_goto01", type: "go_to", target: "n_a00001", ...extra }]), "strict");
    const r = parse({});
    expect(r.ok && r.def.nodes[1]).toMatchObject({ type: "go_to", max: 3 });
    expect(parse({ max: 20 }).ok).toBe(true);
    expect(parse({ max: 21 }).ok).toBe(false);
    expect(parse({ max: 0 }).ok).toBe(false);
  });

  test("every wait gets max_days 90 by default and refuses more than 365", () => {
    const parse = (extra: Record<string, unknown>) => parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "duration", minutes: 15 }, ...extra }]), "strict");
    const r = parse({});
    expect(r.ok && r.def.nodes[0]).toMatchObject({ type: "wait", max_days: 90 });
    expect(parse({ max_days: 365 }).ok).toBe(true);
    expect(parse({ max_days: 366 }).ok).toBe(false);
    expect(parse({ max_days: 0 }).ok).toBe(false);
  });

  test("the four wait kinds parse and a made-up one does not", () => {
    const wait = (w: unknown) => parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: w, if_passed: "skip" }]), "strict").ok;
    expect(wait({ kind: "until", at: "2026-12-01T09:00:00Z" })).toBe(true);
    expect(wait({ kind: "record", field: "appointment.starts_at", offset_minutes: -1440 })).toBe(true);
    expect(wait({ kind: "record", field: "invoice.due_on", offset_minutes: 60 })).toBe(true);
    expect(wait({ kind: "record", field: "contact.created_at", offset_minutes: 0 })).toBe(false);
    expect(wait({ kind: "event", event: "message.replied", on_timeout: [tag()] })).toBe(true);
    expect(wait({ kind: "event", event: "message.replied" })).toBe(false);
    expect(wait({ kind: "forever" })).toBe(false);
  });

  test("an event wait may carry a timeout in minutes, at most max_days of minutes (EN18)", () => {
    const wait = (timeout_minutes: unknown, extra: Record<string, unknown> = {}) =>
      parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "event", event: "message.replied", timeout_minutes, on_timeout: [tag()] }, ...extra }]), "strict");
    expect(wait(15).ok).toBe(true);
    expect(wait(1).ok).toBe(true);
    expect(wait(undefined).ok).toBe(true);
    expect(wait(90 * 1440).ok).toBe(true); // the default max_days is 90
    expect(wait(0).ok).toBe(false);
    expect(wait(-5).ok).toBe(false);
    expect(wait(1.5).ok).toBe(false);
    expect(wait(90 * 1440 + 1).ok).toBe(false);
    expect(wait(1440, { max_days: 1 }).ok).toBe(true);
    expect(wait(1441, { max_days: 1 }).ok).toBe(false);
    expect(wait(365 * 1440, { max_days: 365 }).ok).toBe(true);
    expect(parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "event", event: "message.replied", timeout_minutes: 90 * 1440 + 1, on_timeout: [] } }]), "draft").ok).toBe(false);
    const refused = errorsOf(wait(1441, { max_days: 1 }));
    expect(refused[0]).toMatchObject({ nodeId: "n_wait01", code: "INVALID_STRUCTURE" });
    expect(refused[0]?.message).not.toMatch(/nodes\./);
  });

  // Task R6b-2 (EN428 C10): "wait 3 business days", Monday to Friday, at the same time of day
  test("a business-days wait takes a whole number of days from 1 to 250 and nothing else", () => {
    const wait = (w: Record<string, unknown>) => parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "business_days", ...w }, max_days: 30 }]), "strict");
    expect(wait({ days: 3 }).ok).toBe(true);
    expect(wait({ days: 1 }).ok).toBe(true);
    expect(wait({ days: 250 }).ok).toBe(true);
    for (const days of [0, -1, 1.5, 251, "3"]) expect(wait({ days }).ok, String(days)).toBe(false);
    expect(wait({}).ok).toBe(false);
    expect(wait({ days: 3, at: "09:00" }).ok).toBe(false);
  });

  // Task 74: "every Tuesday and Thursday at 9:00" (GoHighLevel's wait for a day and time)
  test("a recurring wait needs weekdays or month days, not both, and month days stop at 28", () => {
    const wait = (w: Record<string, unknown>, mode: "draft" | "strict" = "strict") => parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "recurring", at: "09:00", ...w } }]), mode);
    expect(wait({ weekdays: [2, 4] }).ok).toBe(true);
    expect(wait({ weekdays: [0, 6] }).ok).toBe(true);
    expect(wait({ weekdays: [0, 1, 2, 3, 4, 5, 6] }).ok).toBe(true);
    expect(wait({ month_days: [1, 15, 28] }).ok).toBe(true);
    expect(wait({ weekdays: [2], at: "23:59" }).ok).toBe(true);
    expect(wait({}).ok).toBe(false); // neither
    expect(wait({ weekdays: [2], month_days: [1] }).ok).toBe(false); // both
    expect(wait({ month_days: [29] }).ok).toBe(false);
    expect(wait({ month_days: [0] }).ok).toBe(false);
    expect(wait({ weekdays: [7] }).ok).toBe(false);
    expect(wait({ weekdays: [-1] }).ok).toBe(false);
    expect(wait({ weekdays: [1.5] }).ok).toBe(false);
    expect(wait({ weekdays: [2, 2] }).ok).toBe(false); // each day once
    expect(wait({ month_days: [15, 15] }).ok).toBe(false);
    expect(wait({ weekdays: [2], at: "9:00" }).ok).toBe(false);
    expect(wait({ weekdays: [2], at: "24:00" }).ok).toBe(false);
    expect(wait({ weekdays: [2], at: "09:00", timeout_minutes: 5 }).ok).toBe(false);
    // a card whose days are not ticked yet saves as a draft, and cannot be published
    expect(wait({ weekdays: [] }, "draft").ok).toBe(true);
    expect(errorsOf(wait({ weekdays: [] }))).toEqual([{ nodeId: "n_wait01", code: "INVALID_PARAMS", message: "Choose at least one day for this wait." }]);
    expect(errorsOf(wait({ month_days: [] }))).toEqual([{ nodeId: "n_wait01", code: "INVALID_PARAMS", message: "Choose at least one day for this wait." }]);
    const refused = errorsOf(wait({ weekdays: [2], month_days: [1] }));
    expect(refused[0]).toMatchObject({ nodeId: "n_wait01", code: "INVALID_STRUCTURE", message: "Choose days of the week or days of the month, not both" });
  });

  // Task 74: "wait until the deal is won, give up after 30 days" (GoHighLevel's wait until conditions are met)
  test("a condition wait re-checks every 60 minutes by default and accepts 15 to 1440", () => {
    const won = { any: [{ all: [{ field: "deal.status", op: "eq", value: "won" }] }] };
    const wait = (w: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "conditions", when: won, on_timeout: [tag()], ...w }, ...extra }]), "strict");
    const r = wait({});
    expect(r.ok && r.def.nodes[0]).toMatchObject({ wait: { kind: "conditions", when: won, recheck_minutes: 60 }, max_days: 90 });
    expect(wait({ recheck_minutes: 15 }).ok).toBe(true);
    expect(wait({ recheck_minutes: 1440 }).ok).toBe(true);
    expect(wait({ recheck_minutes: 14 }).ok).toBe(false);
    expect(wait({ recheck_minutes: 1441 }).ok).toBe(false);
    expect(wait({ recheck_minutes: 30.5 }).ok).toBe(false);
    expect(wait({ on_timeout: undefined }).ok).toBe(false); // the steps after giving up are a list, even when empty
    expect(wait({ on_timeout: [] }).ok).toBe(true);
    expect(wait({ when: { any: [] } }).ok).toBe(false);
    // the branches' conditions: an older contact filter reads as one set of contact fields
    const old = wait({ when: { all: [{ field: "tags", op: "contains", value: "vip" }] } });
    expect(old.ok && old.def.nodes[0]).toMatchObject({ wait: { when: { any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] } } });
    // EN18: a timeout in minutes, at most max_days of them, decides when it gives up; else max_days does
    expect(wait({ timeout_minutes: 30 * 1440 }, { max_days: 30 }).ok).toBe(true);
    expect(wait({ timeout_minutes: 30 * 1440 + 1 }, { max_days: 30 }).ok).toBe(false);
    expect(wait({ timeout_minutes: 0 }).ok).toBe(false);
  });

  test("a condition wait's give-up steps rejoin the main line after it, as an event wait's do", () => {
    const r = parseDefinition(
      wf([
        {
          id: "n_wait001",
          type: "wait",
          wait: { kind: "conditions", when: { any: [{ all: [] }] }, on_timeout: [{ id: "n_gone001", type: "action", kind: "add_tag", params: { tag: "a" } }, { id: "n_gone002", type: "action", kind: "add_tag", params: { tag: "b" } }] },
        },
        { id: "n_last001", type: "exit" },
      ]),
      "strict",
    );
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(walkNodes(r.def).map(({ node, depth }) => `${node.id}:${depth}`)).toEqual(["n_wait001:0", "n_gone001:1", "n_gone002:1", "n_last001:0"]);
    expect([nextNodeId(r.def, "n_wait001"), nextNodeId(r.def, "n_gone001"), nextNodeId(r.def, "n_gone002")]).toEqual(["n_last001", "n_gone002", "n_last001"]);
    expect(findNode(r.def, "n_gone002")).toMatchObject({ params: { tag: "b" } });
  });

  test("a timeout belongs to an event wait only", () => {
    expect(parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "duration", minutes: 15, timeout_minutes: 5 } }]), "draft").ok).toBe(false);
  });

  test("a wait until a time takes a date and time with its offset (EN19)", () => {
    const until = (at: unknown, mode: "draft" | "strict" = "strict") => parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "until", at } }]), mode).ok;
    expect(until("2026-12-01T09:00:00Z")).toBe(true);
    expect(until("2026-12-01T09:00:00-06:00")).toBe(true);
    expect(until("2026-12-01T09:00:00.500+01:00")).toBe(true);
    expect(until("next tuesday")).toBe(false);
    expect(until("2026-12-01T09:00")).toBe(false);
    expect(until("2026-12-01T09:00:00")).toBe(false);
    expect(until("2026-12-01")).toBe(false);
    expect(until("2026-13-01T09:00:00Z")).toBe(false);
    expect(until("", "draft")).toBe(false);
    expect(until(undefined, "draft")).toBe(false);
    const refused = errorsOf(parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "until", at: "next tuesday" } }]), "draft"));
    expect(refused[0]).toMatchObject({ nodeId: "n_wait01", code: "INVALID_STRUCTURE" });
    expect(refused[0]?.message).toBe("Choose a date and time, with its time zone");
  });

  test("an approval takes a role or a person, one to 168 hours, and a timeout list", () => {
    const approval = (extra: Record<string, unknown>) =>
      parseDefinition(wf([{ id: "n_appr01", type: "approval", approver: { role: "owner_or_admin" }, reviews: ["reply"], timeout_hours: 24, on_timeout: [], ...extra }]), "strict").ok;
    expect(approval({})).toBe(true);
    expect(approval({ approver: { user_id: "5f0b1c52-0000-4000-8000-000000000001" } })).toBe(true);
    expect(approval({ approver: { role: "staff" } })).toBe(false);
    expect(approval({ timeout_hours: 169 })).toBe(false);
    expect(approval({ timeout_hours: 0 })).toBe(false);
    expect(approval({ on_timeout: undefined })).toBe(false);
  });

  test("exit and go_to nodes parse", () => expect(parseDefinition(wf([tag(), { id: "n_exit01", type: "exit" }]), "strict").ok).toBe(true));

  test("an action's on_fail takes stop, continue, task or a path of steps", () => {
    const onFail = (on_fail: unknown) => parseDefinition(wf([a("add_tag", { tag: "x" }, { on_fail })]), "strict").ok;
    expect(onFail({ mode: "stop" })).toBe(true);
    expect(onFail({ mode: "continue" })).toBe(true);
    expect(onFail({ mode: "task" })).toBe(true);
    expect(onFail({ mode: "task", title: "Check this" })).toBe(true);
    expect(onFail({ mode: "path", nodes: [tag("y")] })).toBe(true);
    expect(onFail({ mode: "path" })).toBe(false);
    expect(onFail({ mode: "retry" })).toBe(false);
  });

  test.each([
    ["101 steps", () => wf(Array.from({ length: LIMITS.steps + 1 }, () => tag())), "TOO_MANY_STEPS"],
    ["11 branches", () => wf([ifElse("n_if0001", Array.from({ length: LIMITS.branches + 1 }, () => branch()))]), undefined],
    ["depth 6", () => wf(nested(LIMITS.depth + 1)), "TOO_DEEP"],
    ["6 goals", () => wf([], { goals: Array.from({ length: LIMITS.goals + 1 }, () => ({ on: "payment.received", then: { exit: true } })) }), "TOO_MANY_GOALS"],
  ])("strict refuses %s", (_name, build, code) => {
    const r = parseDefinition(build(), "strict");
    expect(r.ok).toBe(false);
    if (code) expect(errorsOf(r)[0]?.code).toBe(code);
  });

  test("strict accepts exactly the limits", () => {
    expect(parseDefinition(wf(Array.from({ length: LIMITS.steps }, () => tag())), "strict").ok).toBe(true);
    expect(parseDefinition(wf(nested(LIMITS.depth)), "strict").ok).toBe(true);
    expect(parseDefinition(wf([], { goals: Array.from({ length: LIMITS.goals }, () => ({ on: "payment.received", then: { exit: true } })) }), "strict").ok).toBe(true);
  });

  test("steps are counted across branches, not only at the top", () => {
    const sixty = () => Array.from({ length: 60 }, () => tag());
    expect(parseDefinition(wf([...sixty(), ifElse("n_if0001", [branch(sixty())])]), "strict").ok).toBe(false);
  });

  test("draft does not check limits", () => expect(parseDefinition(wf(Array.from({ length: LIMITS.steps + 1 }, () => tag())), "draft").ok).toBe(true));

  test("an unknown action or trigger kind is refused and names the node", () => {
    const action = parseDefinition(wf([{ id: "n_bad001", type: "action", kind: "teleport", params: {} }]), "strict");
    expect(errorsOf(action)[0]).toMatchObject({ nodeId: "n_bad001", code: "UNKNOWN_KIND" });
    const trigger = parseDefinition(wf([], { triggers: [trig("t_bad001", "moon.landed")] }), "strict");
    expect(errorsOf(trigger)[0]).toMatchObject({ nodeId: "t_bad001", code: "UNKNOWN_KIND" });
    expect(parseDefinition(wf([{ id: "n_bad001", type: "action", kind: "teleport", params: {} }], { triggers: [trig("t_bad001", "moon.landed")] }), "draft").ok).toBe(true);
  });

  test("action params are checked by the registered schema in strict mode only", () => {
    const def = wf([{ id: "n_tag0001", type: "action", kind: "add_tag", params: { tag: "" } }]);
    expect(parseDefinition(def, "draft").ok).toBe(true);
    const r = parseDefinition(def, "strict");
    expect(errorsOf(r)).toHaveLength(1);
    expect(errorsOf(r)[0]).toMatchObject({ nodeId: "n_tag0001", code: "INVALID_PARAMS" });
    expect(errorsOf(r)[0]?.message).toBeTruthy();
  });

  test("a step or trigger with no params at all is refused in plain words", () => {
    const step = parseDefinition(wf([{ id: "n_none001", type: "action", kind: "add_tag", params: undefined }]), "strict");
    expect(errorsOf(step)[0]).toMatchObject({ nodeId: "n_none001", code: "INVALID_PARAMS", message: "This step needs its settings filled in." });
    const trigger = parseDefinition(wf([], { triggers: [{ id: "t_none001", kind: "contact.tag_added", params: undefined }] }), "strict");
    expect(errorsOf(trigger)[0]).toMatchObject({ nodeId: "t_none001", code: "INVALID_PARAMS", message: "This trigger needs its settings filled in." });
    const empty = parseDefinition(wf([{ id: "n_none001", type: "action", kind: "add_tag", params: {} }]), "strict");
    expect(errorsOf(empty)[0]).toMatchObject({ code: "INVALID_PARAMS", message: "Enter a tag" });
  });

  test("a message body ending in a newline passes strict, and is stored as typed (EN21)", () => {
    const body = "Hi {{contact.first_name}},\n\nThanks for getting in touch.\n";
    const r = parseDefinition(wf([a("send_email", { subject: " Hello ", body }, { purpose: "transactional" })]), "strict");
    expect(r.ok && r.def.nodes[0]).toMatchObject({ params: { subject: " Hello ", body } });
    expect(parseDefinition(wf([a("add_tag", { tag: " vip " })]), "strict").ok).toBe(false);
    expect(errorsOf(parseDefinition(wf([a("add_tag", { tag: " vip " })]), "strict"))[0]).toMatchObject({ code: "INVALID_PARAMS", message: "Remove the spaces around the tag" });
  });

  test("a half-filled step is storable as a draft", () => {
    expect(parseDefinition(wf([{ id: "n_half001", type: "action", kind: "", params: undefined }]), "draft").ok).toBe(true);
    expect(parseDefinition(wf([{ id: "n_half001", type: "action", kind: "send_email", params: { subject: "Hi" } }]), "draft").ok).toBe(true);
    expect(parseDefinition(wf([{ id: "n_half001", type: "action", kind: "send_email", params: { subject: "Hi" } }]), "strict").ok).toBe(false);
  });

  test("trigger params are checked by the registered schema in strict mode only", () => {
    const def = wf([], { triggers: [trig("t_stage01", "opportunity.stage_entered", {})] });
    expect(parseDefinition(def, "draft").ok).toBe(true);
    expect(errorsOf(parseDefinition(def, "strict"))[0]).toMatchObject({ nodeId: "t_stage01", code: "INVALID_PARAMS" });
    expect(parseDefinition(wf([], { triggers: [trig("t_stage01", "opportunity.stage_entered", { pipeline_key: "sales", stage_key: "won" })] }), "strict").ok).toBe(true);
  });

  test("node ids are unique across the whole tree", () => {
    const def = wf([{ id: "n_dup0001", type: "action", kind: "add_tag", params: { tag: "x" } }, ifElse("n_if0001", [branch([{ id: "n_dup0001", type: "exit" }])])]);
    for (const mode of ["draft", "strict"] as const) {
      const r = parseDefinition(def, mode);
      expect(errorsOf(r)).toEqual([{ nodeId: "n_dup0001", code: "DUPLICATE_ID", message: "Two steps share the same id." }]);
    }
  });

  test("a node id must look like n_ and 6 to 16 lowercase letters or digits", () => {
    for (const id of ["n_abc", "x_abcdef", "n_ABCDEF", "n_abcdefghijklmnopq", "n_abc-def"]) {
      expect(parseDefinition(wf([{ id, type: "exit" }]), "draft").ok).toBe(false);
    }
    expect(parseDefinition(wf([{ id: "n_abcdef", type: "exit" }, { id: "n_abcdefghijklmnop", type: "exit" }]), "draft").ok).toBe(true);
  });

  test("content_class takes only F's four classes", () => {
    for (const content_class of ["status", "document", "stip", "appointment"]) {
      expect(parseDefinition(wf([a("send_sms", { body: "Hi" }, { content_class, purpose: "transactional" })]), "draft").ok).toBe(true);
    }
    expect(parseDefinition(wf([a("send_sms", { body: "Hi" }, { content_class: "promo" })]), "draft").ok).toBe(false);
  });

  test("purpose is marketing or transactional", () => {
    expect(parseDefinition(wf([a("send_sms", { body: "Hi" }, { purpose: "marketing", send_anyway: true })]), "draft").ok).toBe(true);
    expect(parseDefinition(wf([a("send_sms", { body: "Hi" }, { purpose: "internal" })]), "draft").ok).toBe(false);
  });

  test("two triggers parse; an 11th is refused; a second schedule trigger is ONE_SCHEDULE", () => {
    const two = [trig("t_one0001"), trig("t_two0001", "contact.tag_added", { tag: "vip" })];
    expect(parseDefinition(wf([], { triggers: two }), "strict").ok).toBe(true);
    const eleven = Array.from({ length: LIMITS.triggers + 1 }, (_, i) => trig(`t_many${String(i).padStart(3, "0")}`));
    expect(parseDefinition(wf([], { triggers: eleven }), "strict").ok).toBe(false);
    expect(parseDefinition(wf([], { triggers: eleven.slice(0, LIMITS.triggers) }), "strict").ok).toBe(true);
    expect(parseDefinition(wf([], { triggers: [] }), "draft").ok).toBe(false);
    const schedules = [trig("t_sched01", "schedule", { daily_at: "07:00" }), trig("t_sched02", "schedule", { monthly_day: 1, at: "08:30" })];
    const r = parseDefinition(wf([], { triggers: schedules }), "strict");
    expect(errorsOf(r)[0]).toMatchObject({ code: "ONE_SCHEDULE", message: "A workflow can have one schedule." });
    expect(parseDefinition(wf([], { triggers: schedules }), "draft").ok).toBe(true);
    // One schedule on its own parses. A schedule next to a contact trigger is no longer asserted here: no subject fits both, so the publish check refuses it.
    expect(parseDefinition(wf([], { triggers: [schedules[0]] }), "strict").ok).toBe(true);
  });

  test("a schedule trigger takes a daily time or a monthly day from 1 to 28", () => {
    const schedule = (params: unknown) => parseDefinition(wf([], { triggers: [trig("t_sched01", "schedule", params)] }), "strict").ok;
    expect(schedule({ daily_at: "07:00" })).toBe(true);
    expect(schedule({ daily_at: "23:59" })).toBe(true);
    expect(schedule({ monthly_day: 28, at: "00:00" })).toBe(true);
    expect(schedule({ daily_at: "7:00" })).toBe(false);
    expect(schedule({ daily_at: "24:00" })).toBe(false);
    expect(schedule({ monthly_day: 29, at: "07:00" })).toBe(false);
    expect(schedule({ monthly_day: 0, at: "07:00" })).toBe(false);
    expect(schedule({ monthly_day: 1 })).toBe(false);
    expect(schedule({})).toBe(false);
  });

  test("a trigger may carry a filter in the segment grammar", () => {
    const filtered = (filter: unknown) => parseDefinition(wf([], { triggers: [{ ...trig(), filter }] }), "strict").ok;
    expect(filtered({ all: [{ field: "source", op: "eq", value: "web" }] })).toBe(true);
    expect(filtered({ all: [{ field: "nonsense", op: "eq", value: "x" }] })).toBe(false);
  });

  test("trigger ids are unique and newTriggerId makes ids the schema accepts", () => {
    const dup = parseDefinition(wf([], { triggers: [trig("t_same001"), trig("t_same001", "contact.tag_added")] }), "draft");
    expect(errorsOf(dup)).toEqual([{ nodeId: "t_same001", code: "DUPLICATE_ID", message: "Two triggers share the same id." }]);
    expect(newTriggerId(() => 0.5)).toMatch(/^t_[a-z0-9]{6,16}$/);
    expect(parseDefinition(wf([], { triggers: [trig(newTriggerId(() => 0.25))] }), "draft").ok).toBe(true);
    expect(parseDefinition(wf([], { triggers: [trig("n_notatrigger")] }), "draft").ok).toBe(false);
  });

  test("goals name an event and then exit or go to a step", () => {
    const goals = (g: unknown) => parseDefinition(wf([tag()], { goals: g }), "strict").ok;
    expect(goals([{ on: "payment.received", then: { exit: true } }, { on: "message.replied", then: { go_to: "n_a00001" } }])).toBe(true);
    expect(goals([{ on: "payment.received", then: { exit: false } }])).toBe(false);
    expect(goals([{ on: "payment.received" }])).toBe(false);
  });

  test("a goal or event wait may name the goal events", () => {
    expect(GOAL_EVENTS).toEqual(["message.replied", "payment.received", "appointment.booked", "link.clicked", "review.received", "opportunity.stage_entered", "appointment.confirmed", "appointment.cancelled", "appointment.reschedule_requested", "payment.disputed", "invoice.voided", "agency.payment_failed", "agency.payment_received", "team.replied", "estimate.accepted", "estimate.declined", "estimate.expired"]);
  });

  test("unknown keys, a wrong schema number and non-objects are refused", () => {
    expect(parseDefinition(wf([], { schema: 2 }), "draft").ok).toBe(false);
    expect(parseDefinition(wf([], { surprise: true }), "draft").ok).toBe(false);
    expect(parseDefinition(wf([{ id: "n_exit01", type: "exit", surprise: 1 }]), "draft").ok).toBe(false);
    for (const junk of [null, undefined, 7, "workflow", [], {}]) expect(parseDefinition(junk, "draft").ok).toBe(false);
  });

  test("a structure error names the step it sits in", () => {
    const r = parseDefinition(wf([ifElse("n_if0001", [branch([{ id: "n_inner01", type: "go_to", target: "n_a00001", max: 99 }])])]), "draft");
    expect(errorsOf(r)[0]).toMatchObject({ nodeId: "n_inner01", code: "INVALID_STRUCTURE" });
  });

  test("a range error with our own message drops the developer path; zod's own text keeps it", () => {
    const range = parseDefinition(wf([{ id: "n_wait01", type: "wait", wait: { kind: "duration", minutes: 15 }, max_days: 400 }]), "draft");
    expect(errorsOf(range)[0]).toMatchObject({ nodeId: "n_wait01", message: "A wait can last at most 365 days" });
    const extra = parseDefinition(wf([{ id: "n_exit01", type: "exit", surprise: 1 }]), "draft");
    expect(errorsOf(extra)[0]?.message).toMatch(/^nodes\.0: /);
  });

  test("it never throws, and caps the errors it returns", () => {
    let deep: unknown = [];
    for (let i = 0; i < 50_000; i++) deep = [{ id: "n_deep001", type: "if_else", branches: [{ label: "B", when: { all: [] }, nodes: deep }], else: [] }];
    expect(() => parseDefinition(wf(deep as unknown[]), "draft")).not.toThrow();
    const many = Array.from({ length: 500 }, () => ({ id: "bad", type: "exit" }));
    expect(errorsOf(parseDefinition(wf(many), "draft")).length).toBeLessThanOrEqual(50);
  });

  test("the parsed definition keeps params exactly as given", () => {
    const params = { tag: "vip", extra: "kept for the executor to refuse" };
    const r = parseDefinition(wf([{ id: "n_keep001", type: "action", kind: "add_tag", params }]), "draft");
    expect(r.ok && r.def.nodes[0]).toMatchObject({ params });
  });
});

// Task 68: "Assign an owner" gives one person, or takes turns by shares.
describe("assign_owner", () => {
  const M = "11111111-1111-1111-1111-111111111111";
  const D = "55555555-5555-5555-5555-555555555555";
  const S = "44444444-4444-4444-4444-444444444444";
  const owner = (params: unknown) => actionSpec("assign_owner")!.params.safeParse(params);
  const firstError = (params: unknown) => errorsOf(parseDefinition(wf([{ id: "n_own0001", type: "action", kind: "assign_owner", params }]), "strict"))[0]?.message;

  test("an older assign_owner { user_id } still parses as mode user", () => {
    expect(owner({ user_id: M })).toMatchObject({ success: true, data: { mode: "user", user_id: M } });
    expect(owner({ mode: "user", user_id: M })).toMatchObject({ success: true, data: { mode: "user", user_id: M } });
    expect(parseDefinition(wf([a("assign_owner", { user_id: M })]), "strict").ok).toBe(true);
    // the draft keeps what the author stored; the executor parses it (Task 9's carry)
    const r = parseDefinition(wf([{ id: "n_own0001", type: "action", kind: "assign_owner", params: { user_id: M } }]), "strict");
    expect(r.ok && r.def.nodes[0]).toMatchObject({ params: { user_id: M } });
    expect(firstError({})).toBe("Choose a person");
    expect(firstError({ user_id: "somebody" })).toBe("Choose a person");
    expect(owner({ user_id: M, only_unassigned: true }).success).toBe(false); // one person has no split to keep
  });

  test("rotate needs 2–20 people with whole-number shares from 1 to 100", () => {
    const people = (n: number, weight = 1) => Array.from({ length: n }, (_, i) => ({ user_id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`, weight }));
    expect(owner({ mode: "rotate", users: [{ user_id: M, weight: 5 }, { user_id: D, weight: 2 }], only_unassigned: true }).success).toBe(true);
    expect(owner({ mode: "rotate", users: people(20, 100), only_unassigned: false }).success).toBe(true);
    // only_unassigned defaults to true, the safe choice
    expect(owner({ mode: "rotate", users: [{ user_id: M, weight: 1 }, { user_id: S, weight: 1 }] })).toMatchObject({ success: true, data: { only_unassigned: true } });
    expect(firstError({ mode: "rotate", users: [{ user_id: M, weight: 1 }], only_unassigned: true })).toBe("Tick at least 2 people to take turns");
    expect(firstError({ mode: "rotate", users: people(21), only_unassigned: true })).toBe("Take turns among 20 people or fewer");
    expect(firstError({ mode: "rotate", users: [{ user_id: M, weight: 1 }, { user_id: M, weight: 2 }], only_unassigned: true })).toBe("Tick each person once");
    for (const weight of [0, 101, 1.5]) expect(firstError({ mode: "rotate", users: [{ user_id: M, weight }, { user_id: D, weight: 1 }], only_unassigned: true })).toBe("Use a whole number from 1 to 100");
    expect(firstError({ mode: "rotate", users: [{ user_id: M, weight: 1 }, { user_id: "somebody", weight: 1 }], only_unassigned: true })).toBe("Choose a person");
    expect(owner({ mode: "rotate", users: [{ user_id: M, weight: 1 }, { user_id: D, weight: 1 }], only_unassigned: "yes" }).success).toBe(false);
    expect(owner({ mode: "team", team_id: 1 }).success).toBe(false); // teams wait for #1e
  });

  test("the card's sentence says how the turns go", () => {
    const say = (params: unknown) => actionSpec("assign_owner")!.describe(params);
    expect(say({ user_id: M })).toBe("Make one team member the owner");
    expect(say({ mode: "rotate", users: [{ user_id: M, weight: 2 }, { user_id: D, weight: 1 }], only_unassigned: true })).toBe(
      "Take turns among 2 people, shares 2 and 1, only where there is no owner yet",
    );
    expect(say({ mode: "rotate", users: [{ user_id: M, weight: 1 }, { user_id: D, weight: 1 }, { user_id: S, weight: 1 }], only_unassigned: false })).toBe(
      "Take turns among 3 people, an equal share each",
    );
  });
});

describe("tree helpers", () => {
  // a1, an if_else (branch [x1, x2], else [e1]), a2 (on_fail path [p1, p2]), an event wait (on_timeout [t1]), an approval (on_timeout [q1]), last
  const tree = () => {
    const def = parseDefinition(
      wf([
        { id: "n_aone001", type: "action", kind: "add_tag", params: { tag: "a" } },
        ifElse("n_if00001", [branch([{ id: "n_xone001", type: "exit" }, { id: "n_xtwo001", type: "exit" }], "One")], [{ id: "n_eone001", type: "exit" }]),
        { id: "n_atwo001", type: "action", kind: "add_tag", params: { tag: "b" }, on_fail: { mode: "path", nodes: [{ id: "n_pone001", type: "exit" }, { id: "n_ptwo001", type: "exit" }] } },
        { id: "n_wait001", type: "wait", wait: { kind: "event", event: "message.replied", on_timeout: [{ id: "n_tone001", type: "exit" }] } },
        { id: "n_appr001", type: "approval", approver: { role: "owner_or_admin" }, reviews: [], timeout_hours: 24, on_timeout: [{ id: "n_qone001", type: "exit" }] },
        { id: "n_last001", type: "exit" },
      ]),
      "draft",
    );
    if (!def.ok) throw new Error(JSON.stringify(def.errors));
    return def.def;
  };

  test("nextNodeId: a branch rejoins after its if_else, an on_fail path rejoins after its action, the last node ends", () => {
    const def = tree();
    const next = (id: string) => nextNodeId(def, id);
    expect(next("n_aone001")).toBe("n_if00001");
    expect(next("n_if00001")).toBe("n_atwo001");
    expect(next("n_xone001")).toBe("n_xtwo001");
    expect(next("n_xtwo001")).toBe("n_atwo001");
    expect(next("n_eone001")).toBe("n_atwo001");
    expect(next("n_atwo001")).toBe("n_wait001");
    expect(next("n_pone001")).toBe("n_ptwo001");
    expect(next("n_ptwo001")).toBe("n_wait001");
    expect(next("n_tone001")).toBe("n_appr001");
    expect(next("n_last001")).toBeNull();
    expect(next("n_missing1")).toBeNull();
  });

  // Task 32 (ledger l.58): a timed-out approval's steps end the run, so a later send of an unapproved draft can never follow them
  test("nextNodeId: an approval's timeout list never rejoins the main line", () => {
    const def = tree();
    expect(nextNodeId(def, "n_qone001")).toBeNull();
    expect([inApprovalTimeout(def, "n_qone001"), inApprovalTimeout(def, "n_tone001"), inApprovalTimeout(def, "n_appr001")]).toEqual([true, false, false]);
  });

  test("nextNodeId: a branch at the end of a nested list climbs to the next node that exists", () => {
    const r = parseDefinition(wf([ifElse("n_out0001", [branch([ifElse("n_in00001", [branch([{ id: "n_leaf001", type: "exit" }])])])])]), "draft");
    if (!r.ok) throw new Error("fixture");
    expect(nextNodeId(r.def, "n_leaf001")).toBeNull();
    const r2 = parseDefinition(wf([ifElse("n_out0001", [branch([ifElse("n_in00001", [branch([{ id: "n_leaf001", type: "exit" }])])])]), { id: "n_after01", type: "exit" }]), "draft");
    if (!r2.ok) throw new Error("fixture");
    expect(nextNodeId(r2.def, "n_leaf001")).toBe("n_after01");
  });

  test("walkNodes lists every node in document order with its depth and list", () => {
    expect(walkNodes(tree()).map(({ node, depth, listPath }) => [node.id, depth, listPath])).toEqual([
      ["n_aone001", 0, "nodes"],
      ["n_if00001", 0, "nodes"],
      ["n_xone001", 1, "nodes[1].branches[0].nodes"],
      ["n_xtwo001", 1, "nodes[1].branches[0].nodes"],
      ["n_eone001", 1, "nodes[1].else"],
      ["n_atwo001", 0, "nodes"],
      ["n_pone001", 1, "nodes[2].on_fail.nodes"],
      ["n_ptwo001", 1, "nodes[2].on_fail.nodes"],
      ["n_wait001", 0, "nodes"],
      ["n_tone001", 1, "nodes[3].wait.on_timeout"],
      ["n_appr001", 0, "nodes"],
      ["n_qone001", 1, "nodes[4].on_timeout"],
      ["n_last001", 0, "nodes"],
    ]);
  });

  test("findNode and firstNodeId", () => {
    const def = tree();
    expect(findNode(def, "n_ptwo001")).toMatchObject({ id: "n_ptwo001", type: "exit" });
    expect(findNode(def, "n_missing1")).toBeUndefined();
    expect(firstNodeId(def)).toBe("n_aone001");
    expect(firstNodeId({ ...def, nodes: [] })).toBeNull();
  });
});

// Task 75: the A/B split. Its percentages adding up to 100 is a publish check (SPLIT_TOTAL), so a draft with 60 and 30 still saves.
describe("split", () => {
  // `id` left out is an older draft's path
  const path = (percent: unknown, nodes: unknown[] = [], label: unknown = "Path", id?: unknown) => ({ ...(id === undefined ? {} : { id }), label, percent, nodes });
  const split = (id: string, paths: unknown[]) => ({ id, type: "split", paths });
  const messageOf = (r: ReturnType<typeof parseDefinition>) => errorsOf(r)[0]?.message;
  const both = (nodes: unknown[]) => (["draft", "strict"] as const).map((mode) => parseDefinition(wf(nodes), mode));

  test("a split needs 2 to 5 paths with whole percents from 1 to 99", () => {
    for (const count of [2, 3, 4, 5]) for (const r of both([split("n_split01", Array.from({ length: count }, () => path(20)))])) expect(r.ok, `${count} paths`).toBe(true);
    for (const r of both([split("n_split01", [path(99)])])) expect(messageOf(r)).toBe("A split needs at least 2 paths");
    for (const r of both([split("n_split01", [])])) expect(messageOf(r)).toBe("A split needs at least 2 paths");
    for (const r of both([split("n_split01", Array.from({ length: 6 }, () => path(10)))])) expect(messageOf(r)).toBe("A split can have at most 5 paths");
    for (const percent of [1, 99, 50]) expect(both([split("n_split01", [path(percent), path(5)])]).every((r) => r.ok), `${percent}`).toBe(true);
    for (const percent of [0, 100, -5, 50.5, "50", null, undefined, Number.NaN]) {
      for (const r of both([split("n_split01", [path(percent), path(50)])])) {
        expect(r.ok, `${String(percent)}`).toBe(false);
        expect(messageOf(r), `${String(percent)}`).toBe("Use a whole percent from 1 to 99");
      }
    }
  });

  test("a path has a name of 1 to 40 characters", () => {
    for (const r of both([split("n_split01", [path(50, [], "A".repeat(40)), path(50)])])) expect(r.ok).toBe(true);
    for (const r of both([split("n_split01", [path(50, [], "A".repeat(41)), path(50)])])) expect(messageOf(r)).toBe("A path name can have at most 40 characters");
    for (const label of ["", "   ", null, 7]) for (const r of both([split("n_split01", [path(50, [], label), path(50)])])) expect(r.ok, `${String(label)}`).toBe(false);
    expect(messageOf(parseDefinition(wf([split("n_split01", [path(50, [], ""), path(50)])]), "draft"))).toBe("Name each path");
  });

  test("a split that does not add up to 100 still saves and parses; only publishing refuses it", () => {
    for (const r of both([split("n_split01", [path(60), path(30)])])) expect(r.ok).toBe(true);
  });

  test("a split takes its paths and nothing else", () => {
    expect(parseDefinition(wf([{ ...split("n_split01", [path(50), path(50)]), else: [] }]), "draft").ok).toBe(false);
    expect(parseDefinition(wf([{ id: "n_split01", type: "split" }]), "draft").ok).toBe(false);
    expect(parseDefinition(wf([split("n_split01", [{ ...path(50), when: { any: [] } }, path(50)])]), "draft").ok).toBe(false);
  });

  test("nextNodeId rejoins after a split", () => {
    const r = parseDefinition(
      wf([
        { id: "n_first01", type: "exit" },
        split("n_split01", [
          path(40, [{ id: "n_aone001", type: "exit" }, { id: "n_atwo001", type: "exit" }], "A"),
          path(30, [], "B"),
          path(30, [{ id: "n_cone001", type: "exit" }], "C"),
        ]),
        { id: "n_last001", type: "exit" },
      ]),
      "draft",
    );
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    const next = (id: string) => nextNodeId(r.def, id);
    // a path's steps run in order, then the line goes on after the split; an empty path goes straight past it
    expect([next("n_first01"), next("n_split01"), next("n_aone001"), next("n_atwo001"), next("n_cone001"), next("n_last001")]).toEqual(["n_split01", "n_last001", "n_atwo001", "n_last001", "n_last001", null]);
  });

  test("a path inside the last list of a split climbs out to the next step that exists", () => {
    const r = parseDefinition(wf([split("n_outer01", [path(50, [split("n_inner01", [path(50, [{ id: "n_leaf001", type: "exit" }]), path(50)])]), path(50)]), { id: "n_after01", type: "exit" }]), "draft");
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(nextNodeId(r.def, "n_leaf001")).toBe("n_after01");
    expect(nextNodeId(r.def, "n_inner01")).toBe("n_after01");
  });

  test("walkNodes lists a split's steps by path, one level deeper, and findNode finds them", () => {
    const r = parseDefinition(wf([split("n_split01", [path(50, [{ id: "n_aone001", type: "exit" }]), path(50, [{ id: "n_bone001", type: "exit" }])]), { id: "n_last001", type: "exit" }]), "draft");
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(walkNodes(r.def).map(({ node, depth, listPath }) => [node.id, depth, listPath])).toEqual([
      ["n_split01", 0, "nodes"],
      ["n_aone001", 1, "nodes[0].paths[0].nodes"],
      ["n_bone001", 1, "nodes[0].paths[1].nodes"],
      ["n_last001", 0, "nodes"],
    ]);
    expect(findNode(r.def, "n_bone001")).toMatchObject({ type: "exit" });
  });

  test("a split's steps count toward the step limit and the depth limit", () => {
    const sixty = () => Array.from({ length: 60 }, () => tag());
    expect(parseDefinition(wf([...sixty(), split("n_split01", [path(50, sixty()), path(50)])]), "strict").ok).toBe(false);
    let inner: unknown[] = [tag()];
    for (let i = 0; i < LIMITS.depth; i++) inner = [split(nid(), [path(50, inner), path(50)])];
    expect(parseDefinition(wf(inner), "strict").ok).toBe(true);
    expect(errorsOf(parseDefinition(wf([split(nid(), [path(50, inner), path(50)])]), "strict")).map((e) => e.code)).toEqual(["TOO_DEEP"]);
  });

  // EN72: a path has an id that stays with it when it is renamed or moved, so the history and the counts name it by that
  test("a path carries an id: p_ and 6 to 16 lowercase letters or digits, kept as given", () => {
    const r = parseDefinition(wf([split("n_split01", [path(50, [], "A", "p_first001"), path(50, [], "B", "p_second02")])]), "strict");
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(r.def.nodes[0]).toMatchObject({ paths: [{ id: "p_first001", label: "A" }, { id: "p_second02", label: "B" }] });
    for (const id of ["first001", "P_first001", "p_short", "p_" + "a".repeat(17), "p_first-01", "", 5, null]) {
      for (const result of both([split("n_split01", [path(50, [], "A", id), path(50)])])) {
        expect(result.ok, `${String(id)}`).toBe(false);
        expect(messageOf(result), `${String(id)}`).toBe("A path id is p_ and 6 to 16 lowercase letters or digits");
      }
    }
  });

  test("an older draft whose paths have no id gets one each, made from the step and the place, the same on every read", () => {
    const old = wf([split("n_split01", [path(50), path(50)]), split("n_split02", [path(50), path(50)])]);
    const [one, two] = [parseDefinition(old, "strict"), parseDefinition(old, "strict")];
    if (!one.ok || !two.ok) throw new Error("fixture");
    const ids = (r: typeof one) => r.def.nodes.flatMap((node) => (node.type === "split" ? node.paths.map((p) => p.id) : []));
    expect(ids(one)).toEqual(ids(two));
    expect(new Set(ids(one)).size).toBe(4); // all four differ
    for (const id of ids(one)) expect(id).toMatch(/^p_[a-z0-9]{6,16}$/);
    // saved with those ids, the draft reads back the same ids
    expect(ids(parseDefinition(JSON.parse(JSON.stringify(one.def)), "strict") as typeof one)).toEqual(ids(one));
  });

  test("two paths of one split may not share an id", () => {
    for (const r of both([split("n_split01", [path(50, [], "A", "p_same0001"), path(50, [], "B", "p_same0001")])])) {
      expect(errorsOf(r).map((e) => [e.code, e.nodeId, e.message])).toEqual([["DUPLICATE_ID", "n_split01", "Two paths share the same id."]]);
    }
    // the same ids in two different splits are fine: a path is named within its split
    for (const r of both([split("n_split01", [path(50, [], "A", "p_same0001"), path(50)]), split("n_split02", [path(50, [], "A", "p_same0001"), path(50)])])) expect(r.ok).toBe(true);
  });

  test("newPathId makes ids the schema accepts", () => {
    expect(newPathId(() => 0.5)).toMatch(/^p_[a-z0-9]{6,16}$/);
    for (const edge of [0, 0.999999999, 1]) expect(newPathId(() => edge)).toMatch(/^p_[a-z0-9]{6,16}$/);
    expect(parseDefinition(wf([split("n_split01", [path(50, [], "A", newPathId()), path(50, [], "B", newPathId())])]), "strict").ok).toBe(true);
    expect(new Set(Array.from({ length: 1000 }, () => newPathId())).size).toBe(1000);
  });

  test("a split's step ids must differ from every other id", () => {
    const r = parseDefinition(wf([split("n_split01", [path(50, [{ id: "n_split01", type: "exit" }]), path(50)])]), "draft");
    expect(errorsOf(r).map((e) => e.code)).toEqual(["DUPLICATE_ID"]);
  });
});

describe("ids", () => {
  test("newNodeId makes ids the schema accepts", () => {
    expect(newNodeId(() => 0.5)).toMatch(/^n_[a-z0-9]{6,16}$/);
    for (const edge of [0, 0.999999999, 1]) expect(newNodeId(() => edge)).toMatch(/^n_[a-z0-9]{6,16}$/);
    for (let i = 0; i < 200; i++) expect(newNodeId()).toMatch(/^n_[a-z0-9]{6,16}$/);
    expect(parseDefinition(wf([{ id: newNodeId(), type: "exit" }]), "draft").ok).toBe(true);
  });

  test("random ids do not repeat in practice", () => expect(new Set(Array.from({ length: 1000 }, () => newNodeId())).size).toBe(1000));
});

// `levels` if_else nodes inside each other, with one action at the bottom: the action sits `levels` lists deep.
function nested(levels: number): unknown[] {
  let inner: unknown[] = [tag()];
  for (let i = 0; i < levels; i++) inner = [ifElse(nid(), [branch(inner)])];
  return inner;
}

// Ruling EN110 (Task 22 fix round 3): "Who it runs for" follows the triggers. When every trigger is an appointment's, a contact workflow
// becomes an appointment workflow, so a wait after the visit reads that visit; a person's own pick of Contact afterwards sticks.
describe("fitSubject", () => {
  const draft = (kinds: string[], subject: WorkflowDefinition["settings"]["subject"] = "contact"): WorkflowDefinition => ({
    schema: 1,
    triggers: kinds.map((kind, i) => ({ id: `t_trig000${i}`, kind, params: {} })),
    settings: { subject, reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [],
  });

  test("a new workflow started by Appointment completed runs for appointments", () => {
    expect(fitSubject(draft(["appointment.completed"]), draft([])).settings.subject).toBe("appointment");
    expect(fitSubject(draft(["appointment.booked", "appointment.no_show"]), draft(["contact.created"])).settings.subject).toBe("appointment");
  });

  test("mixed triggers leave it as it is", () => {
    expect(fitSubject(draft(["appointment.booked", "contact.created"]), draft(["appointment.booked"])).settings.subject).toBe("contact");
    // a schedule still makes it the whole business
    expect(fitSubject(draft(["schedule"]), draft([])).settings.subject).toBe("client");
  });

  test("a person's own pick of Contact survives a later trigger change", () => {
    expect(fitSubject(draft(["appointment.booked", "appointment.changed"]), draft(["appointment.booked"])).settings.subject).toBe("contact");
  });
});

// "Notify the team" (Task 21, extended by Task 82): who (the owners and admins, the assigned person or one member), how (a task, an email,
// an alert in the app; texts to the team are not built, EN136) and an optional message.
describe("Notify the team", () => {
  const notice = actionSpec("internal_notice")!;
  const M = "11111111-1111-1111-1111-111111111111";
  const firstError = (params: unknown) => {
    const parsed = notice.params.safeParse(params);
    return parsed.success ? null : parsed.error.issues[0]!.message;
  };

  test("an older Notify the team step { to } reads as task and email", () => {
    expect(notice.params.parse({ to: "owners_and_admins" })).toEqual({ to: "owners_and_admins", channels: ["task", "email"] });
    expect(notice.params.parse({ to: { user_id: M } })).toEqual({ to: { user_id: M }, channels: ["task", "email"] });
    expect(notice.describe({ to: "owners_and_admins" })).toBe("Tell the owners and admins with a task and an email");
  });

  test("the assigned person, an alert in the app and a message", () => {
    expect(notice.params.parse({ to: "assigned", channels: ["in_app"], message: "New lead: {{contact.first_name}}" })).toEqual({
      to: "assigned",
      channels: ["in_app"],
      message: "New lead: {{contact.first_name}}",
    });
    expect(notice.describe({ to: "assigned", channels: ["task", "in_app"] })).toBe("Tell the assigned person with a task and an alert in the app");
    expect(notice.describe({ to: { user_id: M }, channels: ["task", "email", "in_app"] })).toBe("Tell one team member with a task, an email and an alert in the app");
    expect(notice.textFields).toEqual(["message"]);
  });

  test("at least one way, each once, no texts yet, and a message of 1 to 300 characters", () => {
    expect(firstError({ to: "assigned", channels: [] })).toBe("Choose at least one way to tell them");
    expect(firstError({ to: "assigned", channels: ["task", "task"] })).toBe("Choose each way once");
    expect(firstError({ to: "assigned", channels: ["sms"] })).not.toBeNull(); // EN136: texts to the team are not available yet
    expect(firstError({ to: "assigned", channels: ["in_app"], message: " " })).toBe("Enter a message");
    expect(firstError({ to: "assigned", channels: ["in_app"], message: "x".repeat(301) })).toBe("Use 300 characters or fewer");
    expect(firstError({ to: "everyone" })).toBe("Choose who to tell");
  });
});

// "Send a document for signature" (Task 85b): a saved template, how long its link works and how often to remind; it emails, so it needs an
// email sender, and it runs at most once (a request is never sent twice).
describe("Send a document for signature", () => {
  const send = actionSpec("signing.send")!;
  const firstError = (params: unknown) => {
    const parsed = send.params.safeParse(params);
    return parsed.success ? null : parsed.error.issues[0]!.message;
  };

  test("Send a document for signature needs an email provider and a template", () => {
    expect(send).toMatchObject({ connector: "core", label: "Send a document to sign", needs: "email_provider", delivery: "at_most_once", group: "Messages" });
    expect(send.params.parse({ template_id: 7 })).toEqual({ template_id: 7, expires_in_days: 30, remind_every_days: 3 });
    expect(firstError({})).toBe("Choose a template");
    expect(firstError({ template_id: 0 })).toBe("Choose a template");
    expect(firstError({ template_id: 7, expires_in_days: 61 })).toBe("Use 1 to 60 days");
    expect(firstError({ template_id: 7, remind_every_days: 15 })).toBe("Use 0 to 14 days");
    expect(firstError({ template_id: 7, expires_in_days: 1.5 })).toBe("Use 1 to 60 days");
    expect(send.describe({ template_id: 7 }, { template: (id) => (id === 7 ? "Service agreement" : undefined) })).toBe('Send "Service agreement" for signature, link open 30 days, reminders every 3 days');
    expect(send.describe({ template_id: 8, expires_in_days: 5, remind_every_days: 0 })).toBe("Send a saved template for signature, link open 5 days, no reminders");
    expect(send.fields.map((f) => [f.key, f.input])).toEqual([["template_id", "template"], ["expires_in_days", "number"], ["remind_every_days", "number"]]);
  });
});
