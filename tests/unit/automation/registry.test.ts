import { describe, expect, test } from "vitest";
import { ACTIONS, actionSpec, listActions, listTriggers, TRIGGERS, triggerSpec } from "@/lib/automation/catalog";
import { type ActionSpec, CONNECTOR_KEYS, defineAction } from "@/lib/automation/registry";
import { z } from "zod";

const CORE_ACTIONS = {
  send_email: "Send email",
  send_sms: "Send text",
  internal_notice: "Notify the team",
  create_task: "Create a task",
  add_stage_checklist: "Add the stage's checklist",
  add_note: "Add a note",
  add_tag: "Add a tag",
  remove_tag: "Remove a tag",
  set_field: "Set a field",
  move_stage: "Move the deal to a stage",
  create_deal: "Create a deal",
  assign_owner: "Assign an owner",
};
const CORE_TRIGGERS = {
  "contact.created": "Contact created",
  "contact.tag_added": "Tag added",
  "contact.tag_removed": "Tag removed",
  "opportunity.stage_entered": "Deal entered a stage",
  "task.completed": "Task completed",
  schedule: "On a schedule",
  manual: "Started from a contact",
};
const USER = "5f0b1c52-0000-4000-8000-000000000001";

test("the registry holds the core actions and triggers, with the labels people read", () => {
  expect(Object.fromEntries(ACTIONS.map((spec) => [spec.kind, spec.label]))).toEqual(CORE_ACTIONS);
  expect(Object.fromEntries(TRIGGERS.map((spec) => [spec.kind, spec.label]))).toEqual(CORE_TRIGGERS);
  expect(CONNECTOR_KEYS).toEqual(["core", "webhooks"]);
});

test("action and trigger kinds are unique", () => {
  expect(new Set(ACTIONS.map((spec) => spec.kind)).size).toBe(ACTIONS.length);
  expect(new Set(TRIGGERS.map((spec) => spec.kind)).size).toBe(TRIGGERS.length);
  for (const spec of ACTIONS) expect(actionSpec(spec.kind)).toBe(spec);
  for (const spec of TRIGGERS) expect(triggerSpec(spec.kind)).toBe(spec);
  expect(actionSpec("nope")).toBeUndefined();
  expect(triggerSpec("nope")).toBeUndefined();
});

test("labels are plain words: no underscores, no dots, starting with a capital", () => {
  for (const spec of [...ACTIONS, ...TRIGGERS]) expect(spec.label).toMatch(/^[A-Z][^_.]*$/);
});

test("every send action has needs and at_most_once delivery", () => {
  const sends = ACTIONS.filter((spec) => spec.sends);
  expect(sends.map((spec) => spec.kind).sort()).toEqual(["send_email", "send_sms"]);
  for (const spec of sends) {
    expect(spec.needs).toBeDefined();
    expect(spec.delivery).toBe("at_most_once");
  }
  expect([actionSpec("send_email")?.needs, actionSpec("send_sms")?.needs]).toEqual(["email_provider", "sms_provider"]);
  expect([actionSpec("send_email")?.sends, actionSpec("send_sms")?.sends]).toEqual(["email", "sms"]);
});

test("a send that is blocked becomes a task; the other core steps stop the run", () => {
  for (const spec of ACTIONS) expect(spec.defaultOnFail).toBe(spec.sends ? "task" : "stop");
});

test("records change only our own data (internal delivery) and every spec names a known connector and group", () => {
  for (const spec of ACTIONS) {
    expect(CONNECTOR_KEYS).toContain(spec.connector);
    expect(["Messages", "Records", "Payments", "Calendar", "AI", "Hand-off"]).toContain(spec.group);
    // the staff email of "Notify the team" is never sent twice either
    if (!spec.sends) expect(spec.delivery).toBe(spec.kind === "internal_notice" ? "at_most_once" : "internal");
  }
  for (const spec of TRIGGERS) {
    expect(CONNECTOR_KEYS).toContain(spec.connector);
    expect(spec.subjects.length).toBeGreaterThan(0);
    expect(spec.call).toBeUndefined();
  }
});

test("a field of a step form is named once, and a text field is one the form shows", () => {
  for (const spec of [...ACTIONS, ...TRIGGERS]) {
    const keys = spec.fields.map((field) => field.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const field of spec.fields) expect(field.label).toMatch(/^[A-Z]/);
  }
  for (const spec of ACTIONS) for (const key of spec.textFields ?? []) expect(spec.fields.map((field) => field.key)).toContain(key);
});

describe("listActions", () => {
  test("with no argument every action is connected", () => {
    expect(listActions().map((spec) => spec.kind)).toEqual(ACTIONS.map((spec) => spec.kind));
    expect(listActions().every((spec) => spec.connected)).toBe(true);
  });

  test("listActions(connected) marks actions whose connector is not connected", () => {
    const hook: ActionSpec = defineAction({
      kind: "test.hook",
      connector: "webhooks",
      group: "Hand-off",
      label: "Send a test hook",
      params: z.strictObject({}),
      delivery: "same_id_resend",
      defaultOnFail: "stop",
      fields: [],
      describe: () => "Send a test hook",
    });
    ACTIONS.push(hook);
    try {
      expect(listActions(new Set()).find((spec) => spec.kind === "test.hook")?.connected).toBe(false);
      expect(listActions(new Set(["webhooks"])).find((spec) => spec.kind === "test.hook")?.connected).toBe(true);
      // core needs no connection
      expect(listActions(new Set()).filter((spec) => spec.connector === "core").every((spec) => spec.connected)).toBe(true);
      // the unconnected action stays in the list, so a draft can still hold it
      expect(listActions(new Set()).map((spec) => spec.kind)).toContain("test.hook");
    } finally {
      ACTIONS.splice(ACTIONS.indexOf(hook), 1);
    }
  });

  test("listTriggers lists every trigger", () => expect(listTriggers().map((spec) => spec.kind)).toEqual(TRIGGERS.map((spec) => spec.kind)));
});

describe("core action params", () => {
  const cases: [string, unknown, unknown][] = [
    ["send_email", { subject: "Hi", body: "Hello there" }, { subject: "Hi" }],
    ["send_sms", { body: "Hello there" }, { body: "" }],
    ["internal_notice", { to: "owners_and_admins" }, { to: "everyone" }],
    ["create_task", { title: "Call", due_in_hours: 1 }, { title: "Call", due_in_hours: -1 }],
    ["add_stage_checklist", {}, { stage: "won" }],
    ["add_note", { text: "Called, no answer" }, { text: " " }],
    ["add_tag", { tag: "vip" }, { tag: "" }],
    ["remove_tag", { tag: "vip" }, { tag: "t".repeat(51) }],
    ["set_field", { object: "opportunity", key: "a2p_status", value: "Approved" }, { object: "invoice", key: "a", value: "b" }],
    ["move_stage", { pipeline_key: "sales", stage_key: "won" }, { pipeline_key: "sales" }],
    ["create_deal", { name: "Web lead" }, { name: "" }],
    ["assign_owner", { user_id: USER }, { user_id: "somebody" }],
  ];

  test.each(cases)("%s accepts a filled step and refuses a wrong one", (kind, good, bad) => {
    const spec = actionSpec(kind);
    expect(spec?.params.safeParse(good).success).toBe(true);
    expect(spec?.params.safeParse(bad).success).toBe(false);
    expect(spec?.params.safeParse(undefined).success).toBe(false);
  });

  test("a notice can go to one person; a task can be left without a due time", () => {
    expect(actionSpec("internal_notice")?.params.safeParse({ to: { user_id: USER } }).success).toBe(true);
    expect(actionSpec("create_task")?.params.safeParse({ title: "Call" }).success).toBe(true);
  });

  test("create_deal keys: a stage needs its pipeline, a pipeline alone is fine, none is fine", () => {
    const params = actionSpec("create_deal")?.params;
    expect(params?.safeParse({ name: "Deal", pipeline_key: "sales" }).success).toBe(true);
    expect(params?.safeParse({ name: "Deal", pipeline_key: "sales", stage_key: "new", value_cents: 5000 }).success).toBe(true);
    expect(params?.safeParse({ name: "Deal", stage_key: "new" }).success).toBe(false);
    expect(params?.safeParse({ name: "Deal", value_cents: 1.5 }).success).toBe(false);
  });

  test("the refusal says what to fix", () => {
    const issue = actionSpec("add_tag")?.params.safeParse({ tag: "" });
    expect(issue?.success === false && issue.error.issues[0]?.message).toBe("Enter a tag");
  });
});

describe("core trigger params", () => {
  test("tag triggers take an optional tag; created and manual take none", () => {
    for (const kind of ["contact.tag_added", "contact.tag_removed"]) {
      expect(triggerSpec(kind)?.params.safeParse({}).success).toBe(true);
      expect(triggerSpec(kind)?.params.safeParse({ tag: "vip" }).success).toBe(true);
      expect(triggerSpec(kind)?.params.safeParse({ tag: "" }).success).toBe(false);
    }
    for (const kind of ["contact.created", "manual", "task.completed"]) {
      expect(triggerSpec(kind)?.params.safeParse({}).success).toBe(true);
      expect(triggerSpec(kind)?.params.safeParse({ x: 1 }).success).toBe(false);
    }
  });

  test("a stage trigger names its pipeline by key and may name a stage", () => {
    const params = triggerSpec("opportunity.stage_entered")?.params;
    expect(params?.safeParse({ pipeline_key: "sales" }).success).toBe(true);
    expect(params?.safeParse({ pipeline_key: "sales", stage_key: "won" }).success).toBe(true);
    expect(params?.safeParse({ stage_key: "won" }).success).toBe(false);
  });
});

describe("describe", () => {
  test("sentences read in plain words and never throw on a half-filled step", () => {
    expect(actionSpec("add_tag")?.describe({ tag: "vip" })).toBe('Add the tag "vip"');
    expect(actionSpec("send_email")?.describe({ subject: "We got your request", body: "Hi" })).toBe('Send the email "We got your request"');
    expect(triggerSpec("opportunity.stage_entered")?.describe({ pipeline_key: "sales", stage_key: "won" })).toBe("A deal enters the stage won in the sales pipeline");
    expect(triggerSpec("schedule")?.describe({ daily_at: "07:00" })).toBe("Every day at 7:00 AM");
    expect(triggerSpec("schedule")?.describe({ monthly_day: 1, at: "13:30" })).toBe("On day 1 of every month at 1:30 PM");
    for (const spec of [...ACTIONS, ...TRIGGERS]) {
      for (const junk of [undefined, null, {}, "x", 7, [], { tag: 5 }]) {
        const text = spec.describe(junk);
        expect(text).toBeTruthy();
        expect(text).not.toMatch(/[_{}]|undefined|null|NaN/);
      }
    }
  });
});
