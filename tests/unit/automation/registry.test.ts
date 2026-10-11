import { describe, expect, test } from "vitest";
import { ACTIONS, actionSpec, listActions, listTriggers, TRIGGERS, triggerSpec } from "@/lib/automation/catalog";
import { type ActionSpec, CONNECTOR_KEYS, defineAction, OPTION_WORDS } from "@/lib/automation/registry";
import { WEBHOOK_FIELDS } from "@/lib/connectors/webhooks/spec";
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
// Task 11: webhooks in
const WEBHOOK_TRIGGERS = {
  "lead.received": "New lead",
  "webhook.received": "Webhook received",
};
// Task 12: webhooks out (GHL row Q5: a connector brings its own steps)
const WEBHOOK_ACTIONS = { "webhook.send": "Send a webhook" };
const USER = "5f0b1c52-0000-4000-8000-000000000001";

test("the registry holds the core actions and triggers, with the labels people read", () => {
  expect(Object.fromEntries(ACTIONS.map((spec) => [spec.kind, spec.label]))).toEqual({ ...CORE_ACTIONS, ...WEBHOOK_ACTIONS });
  expect(Object.fromEntries(TRIGGERS.map((spec) => [spec.kind, spec.label]))).toEqual({ ...CORE_TRIGGERS, ...WEBHOOK_TRIGGERS });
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

test("a send that is blocked becomes a task, as does an owner nobody can be (Task 68); the other core steps stop the run", () => {
  for (const spec of ACTIONS) expect(spec.defaultOnFail).toBe(spec.sends || spec.kind === "assign_owner" ? "task" : "stop");
});

test("records change only our own data (internal delivery) and every spec names a known connector and group", () => {
  for (const spec of ACTIONS) {
    expect(CONNECTOR_KEYS).toContain(spec.connector);
    expect(["Messages", "Records", "Payments", "Calendar", "AI", "Hand-off"]).toContain(spec.group);
    // the staff email of "Notify the team" is never sent twice either
    if (!spec.sends && spec.connector === "core") expect(spec.delivery).toBe(spec.kind === "internal_notice" ? "at_most_once" : "internal");
  }
  // an outbound webhook goes again with its same webhook-id, so the receiver can drop a repeat
  expect(actionSpec("webhook.send")).toMatchObject({ connector: "webhooks", group: "Hand-off", delivery: "same_id_resend", defaultOnFail: "stop" });
  expect(actionSpec("webhook.send")?.sends).toBeUndefined();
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

const ACTION_SAMPLES: [string, unknown][] = [
  ["send_email", { subject: "Hi", body: "Hello there" }],
  ["send_sms", { body: "Hello there" }],
  ["internal_notice", { to: "owners_and_admins" }],
  ["internal_notice", { to: { user_id: USER } }],
  ["create_task", { title: "Call", due_in_hours: 1 }],
  ["create_task", { title: "Call" }],
  ["add_stage_checklist", {}],
  ["add_note", { text: "Called, no answer" }],
  ["add_tag", { tag: "vip" }],
  ["remove_tag", { tag: "vip" }],
  ["set_field", { object: "opportunity", key: "a2p_status", value: "Approved" }],
  ["move_stage", { pipeline_key: "sales", stage_key: "won" }],
  ["create_deal", { name: "Web lead" }],
  ["create_deal", { name: "Web lead", pipeline_key: "sales", stage_key: "new", value_cents: 5000 }],
  // Task 1's { user_id } reads as mode user (definition.test.ts); these are the shapes the builder stores
  ["assign_owner", { mode: "user", user_id: USER }],
  ["assign_owner", { mode: "rotate", users: [{ user_id: USER, weight: 2 }, { user_id: "55555555-5555-5555-5555-555555555555", weight: 1 }], only_unassigned: true }],
  ["webhook.send", { endpoint_id: 12, fields: ["contact.first_name", "contact.email", "opportunity.value_cents"] }],
  ["webhook.send", { endpoint_id: 12, fields: [] }],
];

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

describe("webhook triggers (Task 11)", () => {
  test("a new lead can be narrowed to a source and one endpoint; a webhook to one endpoint; both are about the contact", () => {
    const lead = triggerSpec("lead.received");
    const hook = triggerSpec("webhook.received");
    expect([lead?.connector, hook?.connector]).toEqual(["webhooks", "webhooks"]);
    expect([lead?.subjects, hook?.subjects]).toEqual([["contact"], ["contact"]]);
    expect(lead?.params.safeParse({ source: "Webhook" }).success).toBe(false);
    expect(lead?.params.safeParse({ endpoint_id: 0 }).success).toBe(false);
    expect(lead?.params.safeParse({ endpoint_id: "12" }).success).toBe(false);
    expect(hook?.params.safeParse({ source: "webhook" }).success).toBe(false);
    expect(lead?.describe({})).toBe("A new lead arrives");
    expect(lead?.describe({ source: "webhook" })).toBe("A new lead arrives by webhook");
    expect(lead?.describe({ source: "webhook", endpoint_id: 12 })).toBe("A new lead arrives through one chosen webhook");
    expect(hook?.describe({})).toBe("Any webhook receives a delivery");
    expect(hook?.describe({ endpoint_id: 12 })).toBe("One chosen webhook receives a delivery");
  });
});

describe("webhooks out (Task 12)", () => {
  test("webhook.send appears in the step list with the fields from its spec", () => expect(listActions().find((a) => a.kind === "webhook.send")?.fields.map((f) => f.key)).toEqual(["endpoint_id", "fields"]));

  test("its data comes only from the fixed list, which holds no SSN, card, vault field or link", () => {
    expect(WEBHOOK_FIELDS).toEqual([
      "contact.first_name",
      "contact.last_name",
      "contact.email",
      "contact.phone",
      "contact.tags",
      "contact.source",
      "opportunity.name",
      "opportunity.value_cents",
      "opportunity.stage_key",
      "invoice.number",
      "invoice.total_cents",
      "invoice.status",
    ]);
    const params = actionSpec("webhook.send")?.params;
    const ok = (value: unknown) => params?.safeParse(value).success;
    expect(ok({ endpoint_id: 3, fields: [...WEBHOOK_FIELDS] })).toBe(true);
    for (const field of ["contact.custom", "contact.ssn", "contact.card_number", "vault.ssn", "document.link", "contact", "contact.first_name ", "invoice.pay_link"]) {
      expect(ok({ endpoint_id: 3, fields: [field] }), field).toBe(false);
    }
    expect(ok({ endpoint_id: 0, fields: [] })).toBe(false);
    expect(ok({ endpoint_id: "3", fields: [] })).toBe(false);
    expect(ok({ endpoint_id: 3 })).toBe(false);
    expect(ok({ endpoint_id: 3, fields: [], url: "https://x.test" })).toBe(false); // the address is the endpoint's, set by an owner or admin
    expect(actionSpec("webhook.send")?.fields.find((f) => f.key === "fields")).toMatchObject({ input: "checkbox", options: [...WEBHOOK_FIELDS] });
    expect(actionSpec("webhook.send")?.fields.find((f) => f.key === "endpoint_id")).toMatchObject({ input: "endpoint" });
  });

  test("the step card says how much it sends, in plain words", () => {
    const spec = actionSpec("webhook.send");
    expect(spec?.describe({ endpoint_id: 3, fields: ["contact.email"] })).toBe("Send 1 value to a webhook");
    expect(spec?.describe({ endpoint_id: 3, fields: ["contact.email", "contact.phone"] })).toBe("Send 2 values to a webhook");
    expect(spec?.describe({ endpoint_id: 3, fields: [] })).toBe("Send a webhook with no values");
    expect(spec?.describe({ endpoint_id: 3 })).toBe("Send a webhook");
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

  test("a stage trigger names a pipeline, a kind of stage, or both; a stage needs its pipeline (EN17)", () => {
    const params = triggerSpec("opportunity.stage_entered")?.params;
    const ok = (value: unknown) => params?.safeParse(value).success;
    expect(ok({ pipeline_key: "sales" })).toBe(true);
    expect(ok({ pipeline_key: "sales", stage_key: "won" })).toBe(true);
    expect(ok({ stage_kind: "won" })).toBe(true);
    expect(ok({ stage_kind: "open" })).toBe(true);
    expect(ok({ stage_kind: "lost" })).toBe(true);
    expect(ok({ pipeline_key: "sales", stage_kind: "won" })).toBe(true);
    expect(ok({})).toBe(false);
    expect(ok({ stage_key: "won" })).toBe(false);
    expect(ok({ stage_key: "won", stage_kind: "won" })).toBe(false);
    expect(ok({ stage_kind: "maybe" })).toBe(false);
    const issue = params?.safeParse({ stage_key: "won" });
    expect(issue?.success === false && issue.error.issues[0]?.path).toEqual(["stage_key"]);
    expect(triggerSpec("opportunity.stage_entered")?.fields.find((field) => field.key === "stage_kind")).toMatchObject({ input: "select", options: ["open", "won", "lost"] });
  });
});

// What a trigger's params hold is matched exactly in SQL (params <@ match), so a schema may refuse a value but never change it (EN20).
const TRIGGER_SAMPLES: [string, unknown][] = [
  ["contact.created", {}],
  ["contact.tag_added", { tag: "vip" }],
  ["contact.tag_added", {}],
  ["contact.tag_removed", { tag: "old" }],
  ["opportunity.stage_entered", { pipeline_key: "sales", stage_key: "won" }],
  ["opportunity.stage_entered", { stage_kind: "won" }],
  ["opportunity.stage_entered", { pipeline_key: "sales", stage_kind: "open" }],
  ["task.completed", {}],
  ["schedule", { daily_at: "07:00" }],
  ["schedule", { monthly_day: 28, at: "23:59" }],
  ["manual", {}],
  ["lead.received", {}],
  ["lead.received", { source: "webhook" }],
  ["lead.received", { source: "webhook", endpoint_id: 12 }],
  ["webhook.received", {}],
  ["webhook.received", { endpoint_id: 12 }],
];

describe("params are never changed", () => {
  test.each(TRIGGER_SAMPLES)("%s: parse(sample) equals the sample", (kind, sample) => {
    expect(triggerSpec(kind)?.params.parse(sample)).toEqual(sample);
  });

  test("every trigger has a sample", () => expect([...new Set(TRIGGER_SAMPLES.map(([kind]) => kind))].sort()).toEqual(TRIGGERS.map((spec) => spec.kind).sort()));

  test.each(ACTION_SAMPLES)("%s: parse(sample) equals the sample", (kind, sample) => {
    expect(actionSpec(kind)?.params.parse(sample)).toEqual(sample);
  });

  test("every action has a sample", () => expect([...new Set(ACTION_SAMPLES.map(([kind]) => kind))].sort()).toEqual(ACTIONS.map((spec) => spec.kind).sort()));

  test("a key or tag with spaces around it is refused with a plain message, never trimmed", () => {
    const refused = (kind: string, value: unknown, trigger = false) => {
      const result = (trigger ? triggerSpec(kind) : actionSpec(kind))?.params.safeParse(value);
      return result?.success === false ? result.error.issues[0]?.message : "accepted";
    };
    expect(refused("add_tag", { tag: " vip " })).toBe("Remove the spaces around the tag");
    expect(refused("add_tag", { tag: "vip " })).toBe("Remove the spaces around the tag");
    expect(refused("contact.tag_added", { tag: " vip" }, true)).toBe("Remove the spaces around the tag");
    expect(refused("opportunity.stage_entered", { pipeline_key: " sales" }, true)).toBe("Remove the spaces around the pipeline");
    expect(refused("move_stage", { pipeline_key: "sales", stage_key: "won " })).toBe("Remove the spaces around the stage");
    expect(refused("set_field", { object: "contact", key: " a2p_status", value: "x" })).toBe("Remove the spaces around the field");
    expect(refused("create_deal", { name: "Deal", pipeline_key: "sales ", stage_key: "new" })).toBe("Remove the spaces around the pipeline");
    expect(refused("add_tag", { tag: "   " })).toBe("Enter a tag");
    expect(refused("add_tag", { tag: "" })).toBe("Enter a tag");
  });
});

describe("free text keeps its spacing (EN21)", () => {
  // Stored exactly as typed: leading and trailing whitespace is normal, a blank is not.
  const FREE_TEXT: [string, unknown][] = [
    ["send_email", { subject: " Hi there ", body: "Hello\n" }],
    ["send_email", { subject: "Hi", body: "  Hello,\n\nSee you soon.\r\n" }],
    ["send_sms", { body: "Hello \n" }],
    ["create_task", { title: " Call back " }],
    ["add_note", { text: "\n  Called, no answer\n" }],
    ["set_field", { object: "contact", key: "notes", value: " kept as typed " }],
    ["create_deal", { name: " Web lead " }],
  ];

  test.each(FREE_TEXT)("%s accepts it and returns it unchanged", (kind, sample) => {
    const result = actionSpec(kind)?.params.safeParse(sample);
    expect(result?.success).toBe(true);
    expect(result?.success && result.data).toEqual(sample);
  });

  test("a blank is still refused where the text is required", () => {
    const first = (kind: string, value: unknown) => {
      const result = actionSpec(kind)?.params.safeParse(value);
      return result?.success === false ? result.error.issues[0]?.message : "accepted";
    };
    expect(first("send_email", { subject: "Hi", body: " \n " })).toBe("Enter the message");
    expect(first("send_email", { subject: "", body: "Hello" })).toBe("Enter a subject");
    expect(first("send_sms", { body: "\n" })).toBe("Enter the message");
    expect(first("create_task", { title: "   " })).toBe("Enter a title");
    expect(first("add_note", { text: "" })).toBe("Enter a note");
  });

  test("the length limit still applies", () => {
    expect(actionSpec("send_sms")?.params.safeParse({ body: `${"x".repeat(1_599)}\n` }).success).toBe(true);
    expect(actionSpec("send_sms")?.params.safeParse({ body: `${"x".repeat(1_600)}\n` }).success).toBe(false);
  });

  test("a tag is still matched exactly, so spaces around it are refused", () => {
    expect(actionSpec("add_tag")?.params.safeParse({ tag: " vip " }).success).toBe(false);
    expect(actionSpec("add_tag")?.params.safeParse({ tag: "vip" }).success).toBe(true);
  });
});

describe("a missing field is refused in plain words", () => {
  test("no action or trigger answers with zod's default text", () => {
    for (const spec of [...ACTIONS, ...TRIGGERS]) {
      const result = spec.params.safeParse({});
      if (result.success) continue;
      for (const issue of result.error.issues) expect(issue.message, `${spec.kind}: ${issue.message}`).not.toMatch(/^Invalid (input|option)|expected .+ received|^Too (small|big)/);
    }
  });

  test("an empty add_tag asks for a tag, an empty set_field asks for a record", () => {
    const first = (kind: string) => {
      const result = actionSpec(kind)?.params.safeParse({});
      return result?.success === false ? result.error.issues[0]?.message : "accepted";
    };
    expect(first("add_tag")).toBe("Enter a tag");
    expect(first("move_stage")).toBe("Choose a pipeline");
    expect(first("assign_owner")).toBe("Choose a person");
    expect(first("set_field")).toBe("Choose contact or deal");
  });
});

describe("describe", () => {
  test("sentences read in plain words and never throw on a half-filled step", () => {
    expect(actionSpec("add_tag")?.describe({ tag: "vip" })).toBe('Add the tag "vip"');
    expect(actionSpec("send_email")?.describe({ subject: "We got your request", body: "Hi" })).toBe('Send the email "We got your request"');
    expect(triggerSpec("opportunity.stage_entered")?.describe({ pipeline_key: "sales", stage_key: "won" })).toBe("A deal enters the stage won in the sales pipeline");
    const stage = triggerSpec("opportunity.stage_entered");
    expect(stage?.describe({ pipeline_key: "sales" })).toBe("A deal enters any stage of the sales pipeline");
    expect(stage?.describe({ stage_kind: "won" })).toBe("A deal is won in any pipeline");
    expect(stage?.describe({ stage_kind: "lost" })).toBe("A deal is lost in any pipeline");
    expect(stage?.describe({ stage_kind: "open" })).toBe("A deal enters an open stage in any pipeline");
    expect(stage?.describe({ pipeline_key: "sales", stage_kind: "won" })).toBe("A deal is won in the sales pipeline");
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

test("every option a step or a trigger offers has the words the builder shows, never the stored code", () => {
  const options = [...ACTIONS, ...TRIGGERS].flatMap((spec) => spec.fields.flatMap((field) => field.options ?? []));
  expect(options.length).toBeGreaterThan(0);
  for (const option of options) expect(OPTION_WORDS[option], option).toMatch(/^[A-Z][a-z]+( [a-z]+)*$/);
  expect(OPTION_WORDS.opportunity).toBe("Deal");
});
