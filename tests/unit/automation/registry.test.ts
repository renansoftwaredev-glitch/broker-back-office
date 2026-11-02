import { describe, expect, test } from "vitest";
import { ACTIONS, actionSpec, listActions, listTriggers, TRIGGERS, triggerSpec } from "@/lib/automation/catalog";
import { type ActionSpec, CONNECTOR_KEYS, defineAction, describeNames, OPTION_WORDS } from "@/lib/automation/registry";
import { WEBHOOK_FIELDS } from "@/lib/connectors/webhooks/spec";
import { z } from "zod";

const CORE_ACTIONS = {
  send_email: "Send an email",
  ai_classify: "Sort with AI",
  ai_draft: "Write a reply with AI",
  ai_summarize: "Summarize with AI",
  send_sms: "Send a text",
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
  // Task 76
  "workflow.start": "Add to another workflow",
  "workflow.remove": "Remove from a workflow",
  calc: "Calculate a value",
  // Task 23
  "digest.send": "Send the daily summary",
  // Task 28b
  "contact.set_dnd": "Turn Do not disturb on or off",
  // Task 85b
  "signing.send": "Send a document to sign",
};
const CORE_TRIGGERS = {
  "contact.created": "Contact created",
  "contact.tag_added": "Tag added",
  "contact.tag_removed": "Tag removed",
  "contact.score_changed": "Score changed", // Task 71
  "opportunity.stage_entered": "Deal entered a stage",
  // Task 79
  "opportunity.stale": "Deal has not moved",
  "task.completed": "Task completed",
  schedule: "On a schedule",
  manual: "Started from a contact",
  // Task 22
  "appointment.booked": "Appointment booked",
  "appointment.changed": "Appointment changed",
  "appointment.no_show": "Appointment no-show",
  "appointment.completed": "Appointment completed",
  "appointment.cancelled": "Appointment cancelled", // Task 101
  "appointment.status_changed": "Appointment status changes", // Task R5d-4
  // Task 29
  "a2p.status_changed": "Texting registration changed",
  // Task 30
  "message.replied": "Reply received",
  "call.missed": "Missed call",
  "call.outcome": "After a call", // Task R4b-1
  // Task 84b
  "document.sent": "Document sent for signature",
  "document.viewed": "Document opened",
  "document.signed": "Document signed",
  "document.declined": "Document declined",
  // Task 94b
  "referral.received": "Partner referral received",
  // Task 94d
  "partner.commission_earned": "Partner commission earned",
};
// Task 24: the payment seam (core steps that need the client's payment provider)
const PAYMENT_ACTIONS = {
  "payment.create_link": "Create a payment link",
  "payment.refund": "Refund the payment",
  "estimate.send": "Send an estimate", // Task 36
  "payment.cancel_subscription": "Cancel the subscription", // Task 37
  "payment.retry": "Try the payment again",
};
const PAYMENT_TRIGGERS = {
  "payment.received": "Payment received",
  "payment.failed": "Payment failed",
  "payment.refunded": "Payment refunded",
  "invoice.paid": "Invoice paid",
  "invoice.sent": "Invoice sent",
  "invoice.overdue": "Invoice overdue",
  "invoice.voided": "Invoice voided",
  "invoice.viewed": "Invoice viewed",
  "invoice.created": "Repeating invoice made", // Task 35
  "estimate.sent": "Estimate sent", // Task 36
  "estimate.accepted": "Estimate accepted",
  "estimate.declined": "Estimate declined",
  "estimate.expired": "Estimate expired",
  "estimate.viewed": "Estimate viewed", // Task 101
  "subscription.created": "Subscription started", // Task 37
  "subscription.cancelled": "Subscription cancelled",
  "subscription.charge_upcoming": "Subscription renews soon",
  "subscription.renewal_notice": "Subscription renewal notice", // Task 100b
};
// Task 25: the agency's Stripe dunning
const STRIPE_ACTIONS = { "stripe.invoice_pay_link": "Get the failed invoice's pay link" };
const STRIPE_TRIGGERS = { "agency.payment_failed": "Agency subscription payment failed", "agency.payment_received": "Agency subscription payment received" }; // Task 101
// Task 11: webhooks in
const WEBHOOK_TRIGGERS = {
  "lead.received": "New lead",
  "webhook.received": "Webhook received",
};
// Task 12: webhooks out (GHL row Q5: a connector brings its own steps)
const WEBHOOK_ACTIONS = { "webhook.send": "Send a webhook" };
// Task 22: Google Calendar
const GOOGLE_ACTIONS = { "calendar.create_event": "Create a calendar event", "gbp.reply": "Post a reply to the review" };
// Task 31: Google Business Profile
const GOOGLE_TRIGGERS = { "review.received": "Review received" };
const USER = "5f0b1c52-0000-4000-8000-000000000001";

test("the registry holds the core actions and triggers, with the labels people read", () => {
  expect(Object.fromEntries(ACTIONS.map((spec) => [spec.kind, spec.label]))).toEqual({ ...CORE_ACTIONS, ...WEBHOOK_ACTIONS, ...GOOGLE_ACTIONS, ...PAYMENT_ACTIONS, ...STRIPE_ACTIONS });
  expect(Object.fromEntries(TRIGGERS.map((spec) => [spec.kind, spec.label]))).toEqual({ ...CORE_TRIGGERS, ...WEBHOOK_TRIGGERS, ...GOOGLE_TRIGGERS, ...PAYMENT_TRIGGERS, ...STRIPE_TRIGGERS });
  expect(CONNECTOR_KEYS).toEqual(["core", "webhooks", "google"]);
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
  expect(sends.map((spec) => spec.kind).sort()).toEqual(["estimate.send", "payment.retry", "send_email", "send_sms"]);
  for (const spec of sends) {
    // Task 36, Task 37: its channel's sender (needs.ts), by its params
    if (spec.kind !== "estimate.send" && spec.kind !== "payment.retry") expect(spec.needs).toBeDefined();
    expect(spec.delivery).toBe("at_most_once");
  }
  expect(actionSpec("estimate.send")?.sends).toBe("sms"); // it can text, so the text rules apply (purpose, call triggers; carry l.67)
  expect(actionSpec("payment.retry")?.sends).toBe("sms"); // Task 37: the same, for the pay link sent again
  expect([actionSpec("send_email")?.needs, actionSpec("send_sms")?.needs]).toEqual(["email_provider", "sms_provider"]);
  expect([actionSpec("send_email")?.sends, actionSpec("send_sms")?.sends]).toEqual(["email", "sms"]);
});

test("a send that is blocked becomes a task, as does an owner nobody can be (Task 68) and a workflow that cannot take them (Task 76); the other core steps stop the run", () => {
  // Task 85b: a document that could not be sent for signature leaves a person a task, as a blocked message does; so does a payment step
  // (Task 24)
  for (const spec of ACTIONS)
    // Task 33: a draft that could not be written leaves a task (the approval would have nothing to show); a label or a note that could
    // not be made lets the run go on
    expect(spec.defaultOnFail).toBe(
      spec.sends || spec.kind === "assign_owner" || spec.kind === "workflow.start" || spec.kind === "signing.send" || spec.group === "Payments" || spec.kind === "ai_draft"
        ? "task"
        : spec.group === "AI"
          ? "continue"
          : "stop",
    );
});

test("records change only our own data (internal delivery) and every spec names a known connector and group", () => {
  for (const spec of ACTIONS) {
    expect(CONNECTOR_KEYS).toContain(spec.connector);
    expect(["Messages", "Records", "Payments", "Calendar", "AI", "Hand-off"]).toContain(spec.group);
    // the staff email of "Notify the team" and of the daily summary (Task 23) is never sent twice either
    // ... nor is a document sent for signature twice (Task 85b)
    // a payment step carries its step key as the provider's idempotency key (Task 24), so a retry never makes a second link or refund
    if (!spec.sends && spec.connector === "core")
      expect(spec.delivery).toBe(["internal_notice", "digest.send", "signing.send"].includes(spec.kind) ? "at_most_once" : spec.group === "Payments" ? "idempotent_key" : "internal");
  }
  // an outbound webhook goes again with its same webhook-id, so the receiver can drop a repeat
  expect(actionSpec("webhook.send")).toMatchObject({ connector: "webhooks", group: "Hand-off", delivery: "same_id_resend", defaultOnFail: "stop" });
  expect(actionSpec("webhook.send")?.sends).toBeUndefined();
  // a calendar event is never added twice (spec 4.3), and it needs a calendar (Task 22)
  expect(actionSpec("calendar.create_event")).toMatchObject({ connector: "google", group: "Calendar", delivery: "at_most_once", needs: "calendar_provider", defaultOnFail: "stop" });
  // a review reply is posted at most once, from the review that started the run (Task 31)
  expect(actionSpec("gbp.reply")).toMatchObject({ connector: "google", delivery: "at_most_once", textFields: ["text"], defaultOnFail: "stop" });
  // Task 31b (EN183): the review is the run's subject, so each review gets its own run, and the builder says so
  expect(triggerSpec("review.received")).toMatchObject({ connector: "google", subjects: ["review"], vars: ["review_id"] });
  expect(triggerSpec("review.received")?.help).toBe("Each new review starts its own run, so reviews that come in together each get one.");
  // Task 37: a subscription is the provider's, not a repeating invoice; the reminder's day is a value the builder offers
  expect(TRIGGERS.filter((spec) => spec.help).map((spec) => spec.kind).sort()).toEqual(["call.outcome", "contact.score_changed", "partner.commission_earned", "referral.received", "review.received", "subscription.charge_upcoming", "subscription.created", "subscription.renewal_notice"]); // Task 71 fix round 1 (I1); Task 92-10b (C52): the partner triggers say whose run it is
  expect(triggerSpec("partner.commission_earned")?.help).toBe("This runs for the business that was referred, not the partner: a text or email in it goes to that business.");
  for (const spec of TRIGGERS) {
    expect(CONNECTOR_KEYS).toContain(spec.connector);
    expect(spec.subjects.length).toBeGreaterThan(0);
    // the one call trigger (Task 83) is pinned below (EN32b)
    if (spec.kind !== "call.missed") expect(spec.call).toBeUndefined();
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
  ["send_sms", { body: "Hello there", email_fallback: { subject: "Hi", body: "Hello there" } }],
  // Task 21's { to } reads as a task and an email (definition.test.ts); these are the shapes the builder stores (Task 82)
  ["internal_notice", { to: "owners_and_admins", channels: ["task", "email"] }],
  ["calendar.create_event", {}],
  ["gbp.reply", { text: "{{draft.reply}}" }],
  ["internal_notice", { to: { user_id: USER }, channels: ["task", "email"] }],
  ["internal_notice", { to: "assigned", channels: ["in_app"], message: "New lead: {{contact.first_name}}" }],
  ["digest.send", { to: "owners_and_admins", skip_if_empty: true }],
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
  // Task 76: a pack template names a workflow by key, a workflow built in the client by id
  ["workflow.start", { workflow: { key: "appointment_reminders" } }],
  ["workflow.start", { workflow: { id: 42 } }],
  ["workflow.remove", { from: "all_others" }],
  ["workflow.remove", { from: "this" }],
  ["workflow.remove", { from: "all" }],
  ["workflow.remove", { from: { key: "nurture" } }],
  ["workflow.remove", { from: { id: 42 } }],
  ["calc", { object: "contact", field: "next_service_date", op: "add_months", amount: 6 }],
  // Task 33: the AI steps, as the builder stores them (defaults filled)
  ["ai_classify", { labels: "praise, complaint, question", source: "review.comment", tag: true }],
  ["ai_draft", { name: "reply", instructions: "Thank them in two sentences.", inputs: ["review.comment", "contact.first_name"], model: "default" }],
  ["ai_draft", { name: "nudge", instructions: "Ask for a good time to call.", inputs: [], model: "opus" }],
  ["ai_draft", { name: "second", mode: "outreach", step: 2, inputs: [], model: "default" }], // Task R6b-2
  ["ai_summarize", { inputs: ["message.last_inbound"] }],
  ["calc", { object: "deal", field: "balance", op: "add", amount: 5_000 }],
  ["calc", { object: "contact", field: "balance", op: "multiply", amount: 1.075 }],
  ["calc", { object: "contact", field: "balance", op: "add", amount: { field: "deposit" } }],
  // Task 28b
  ["contact.set_dnd", { channels: ["sms", "email", "voice"], on: true }],
  ["contact.set_dnd", { channels: ["email"], on: false }],
  // Task 85b
  ["signing.send", { template_id: 7, expires_in_days: 30, remind_every_days: 3 }],
  // Task 24
  ["payment.create_link", { amount: "deal_value", description: "Deposit" }],
  ["payment.create_link", { amount: "invoice_total", description: "Invoice" }],
  ["payment.create_link", { amount: { cents: 12_550 }, description: "Furnace tune-up" }],
  ["payment.refund", {}],
  ["estimate.send", { channel: "email" }], // Task 36
  ["estimate.send", { channel: "sms" }],
  ["payment.cancel_subscription", { at_period_end: true, which: "this" }], // Task 37
  ["payment.cancel_subscription", { at_period_end: false, which: "older_active" }],
  ["payment.cancel_subscription", { at_period_end: true, which: "replaced" }], // Task 101
  ["payment.retry", { channel: "email" }],
  ["payment.retry", { channel: "sms" }],
  // Task 25
  ["stripe.invoice_pay_link", {}],
];

describe("core action params", () => {
  const cases: [string, unknown, unknown][] = [
    ["send_email", { subject: "Hi", body: "Hello there" }, { subject: "Hi" }],
    ["send_sms", { body: "Hello there" }, { body: "" }],
    ["internal_notice", { to: "owners_and_admins" }, { to: "everyone" }],
    ["digest.send", { to: "owners_and_admins", skip_if_empty: false }, { to: { user_id: USER }, skip_if_empty: true }],
    ["create_task", { title: "Call", due_in_hours: 1 }, { title: "Call", due_in_hours: -1 }],
    ["add_stage_checklist", {}, { stage: "won" }],
    ["add_note", { text: "Called, no answer" }, { text: " " }],
    ["add_tag", { tag: "vip" }, { tag: "" }],
    ["remove_tag", { tag: "vip" }, { tag: "t".repeat(51) }],
    ["set_field", { object: "opportunity", key: "a2p_status", value: "Approved" }, { object: "invoice", key: "a", value: "b" }],
    ["move_stage", { pipeline_key: "sales", stage_key: "won" }, { pipeline_key: "sales" }],
    ["create_deal", { name: "Web lead" }, { name: "" }],
    ["assign_owner", { user_id: USER }, { user_id: "somebody" }],
    ["workflow.start", { workflow: { id: 7 } }, { workflow: { id: 0 } }],
    ["workflow.remove", { from: "all_others" }, { from: "everyone" }],
    ["calc", { object: "contact", field: "visits", op: "add", amount: 1 }, { object: "opportunity", field: "visits", op: "add", amount: 1 }],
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

  // Task 30: a text's email fallback is a subject and a message, both or neither
  test("a text may carry an email fallback with a subject and a message; half of one is refused in words", () => {
    const params = actionSpec("send_sms")!.params;
    expect(params.safeParse({ body: "Hi", email_fallback: { subject: "Hi", body: "Hello" } }).success).toBe(true);
    const half = params.safeParse({ body: "Hi", email_fallback: { subject: "Hi" } });
    expect(half.success === false && half.error.issues[0]?.message).toBe("Enter the email's message");
    const blank = params.safeParse({ body: "Hi", email_fallback: { subject: " ", body: "Hello" } });
    expect(blank.success === false && blank.error.issues[0]?.message).toBe("Enter the email's subject");
    expect(params.safeParse({ body: "Hi", email_fallback: { subject: "Hi", body: "Hello", cc: "x" } }).success).toBe(false);
    expect(actionSpec("send_sms")!.textFields).toEqual(["body", "email_fallback.subject", "email_fallback.body"]);
    expect(actionSpec("send_sms")!.describe({ body: "See you", email_fallback: { subject: "Hi", body: "See you" } })).toBe('Send the text "See you", or the email "Hi" when a text cannot go');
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
    // Tasks 45, 47: each lead source tool is one of the "Only leads from" choices, in words
    expect(lead?.fields.find((f) => f.key === "source")?.options).toEqual(["webhook", "zapier", "make", "n8n", "google_ads"]);
    expect(lead?.describe({ source: "zapier" })).toBe("A new lead arrives from Zapier");
    expect(lead?.describe({ source: "google_ads" })).toBe("A new lead arrives from a Google Ads lead form");
    expect(["webhook", "zapier", "make", "n8n", "google_ads"].map((o) => OPTION_WORDS[o])).toEqual(["Webhook", "Zapier", "Make", "n8n", "Google Ads"]);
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

describe("Deal has not moved (Task 79)", () => {
  const stale = triggerSpec("opportunity.stale");
  const PIPELINES = [{ key: "sales", name: "Sales", stages: [{ key: "quote_sent", name: "Quote sent" }] }];
  const names = describeNames([], [], PIPELINES);

  test("it runs for deals only: a number of days, then an optional pipeline and stage", () => {
    expect(stale?.subjects).toEqual(["opportunity"]);
    expect(stale?.fields.map((field) => [field.key, field.input])).toEqual([["days", "number"], ["pipeline_key", "stage"], ["stage_key", "stage"]]);
    // the field's own message is the schema's (review M3): "Use a whole number of days from 1 to 365"
    expect(stale?.fields[0]).toMatchObject({ min: 1, max: 365, unit: "days" });
    // EN39, EN83, EN84: a workflow switched on today starts for deals that are already stale, at the next hourly check after the switch-on
    expect(stale?.fields[0]?.help).toBe("Only open deals count. Deals already past the days count start at the next hourly check after the workflow is switched on.");
  });

  test("days is a whole number from 1 to 365, and a stage needs its pipeline (EN17)", () => {
    const refused = (value: unknown) => {
      const result = stale?.params.safeParse(value);
      return result?.success === false ? result.error.issues.map((issue) => issue.message) : [];
    };
    for (const days of [1, 14, 365]) expect(refused({ days })).toEqual([]);
    for (const days of [0, 366, 1.5, -3, "14"]) expect(refused({ days }), String(days)).toEqual(["Use a whole number of days from 1 to 365"]);
    expect(refused({})).toEqual(["Use a whole number of days from 1 to 365"]);
    expect(refused({ days: 14, stage_key: "quote_sent" })).toEqual(["A stage needs its pipeline"]);
    expect(refused({ days: 14, pipeline_key: " sales" })).toEqual(["Remove the spaces around the pipeline"]);
    expect(refused({ days: 14, stage_kind: "open" })).toHaveLength(1); // no kind of stage: the stale trigger is about a pipeline and a stage
  });

  test("opportunity.stale describes its days, pipeline and stage in words", () => {
    expect(stale?.describe({ days: 14, pipeline_key: "sales", stage_key: "quote_sent" }, names)).toBe("No stage change for 14 days in Sales · Quote sent");
    expect(stale?.describe({ days: 14, pipeline_key: "sales" }, names)).toBe("No stage change for 14 days in Sales");
    expect(stale?.describe({ days: 1 }, names)).toBe("No stage change for 1 day in any pipeline");
    // a pipeline or stage deleted since (or a template's the client never had) reads as one it does not have, never as its key (C112)
    expect(stale?.describe({ days: 7, pipeline_key: "sales", stage_key: "gone" }, names)).toBe("No stage change for 7 days in Sales · a stage this pipeline does not have");
    expect(stale?.describe({ days: 7, pipeline_key: "old_sales", stage_key: "quote_sent" }, names)).toBe("No stage change for 7 days in a pipeline this client does not have");
    // without the client's pipelines (no builder), still no keys
    expect(stale?.describe({ days: 14, pipeline_key: "sales" })).toBe("No stage change for 14 days in one chosen pipeline");
    expect(stale?.describe({ days: 14, pipeline_key: "sales", stage_key: "quote_sent" })).toBe("No stage change for 14 days in one chosen stage");
    expect(stale?.describe({ days: 14, pipeline_key: "sales", stage_key: "quote_sent" }, describeNames([], []))).toBe("No stage change for 14 days in one chosen stage");
  });

  test("a deal entering a stage names the pipeline and stage too when the builder knows them", () => {
    const stage = triggerSpec("opportunity.stage_entered");
    expect(stage?.describe({ pipeline_key: "sales", stage_key: "quote_sent" }, names)).toBe("A deal enters the stage Quote sent in the Sales pipeline");
    expect(stage?.describe({ pipeline_key: "sales" }, names)).toBe("A deal enters any stage of the Sales pipeline");
    expect(stage?.describe({ pipeline_key: "sales", stage_kind: "won" }, names)).toBe("A deal is won in the Sales pipeline");
    // Task 92-10b (C121): a kind of stage beside the stage is said, not dropped (both must match)
    expect(stage?.describe({ pipeline_key: "sales", stage_key: "quote_sent", stage_kind: "won" }, names)).toBe("A deal enters the stage Quote sent in the Sales pipeline, only if it is a won stage");
    expect(stage?.describe({ pipeline_key: "sales", stage_key: "quote_sent", stage_kind: "open" }, names)).toBe("A deal enters the stage Quote sent in the Sales pipeline, only if it is an open stage");
    expect(stage?.describe({ pipeline_key: "old", stage_key: "x" }, names)).toBe("A deal enters a stage this pipeline does not have in a pipeline this client does not have");
  });
});

// Task R5d-4 (D23): one of the client's own appointment statuses, named by its key (kept through renames), as a stage is
describe("Appointment status changes (Task R5d-4)", () => {
  const spec = triggerSpec("appointment.status_changed");
  const names = describeNames([], [], undefined, undefined, undefined, [{ key: "on_the_way", name: "On the way" }]);
  test("it takes one status by key, exactly as stored (matched in SQL as params <@ match)", () => {
    expect(spec?.subjects).toEqual(["appointment", "contact"]);
    expect(spec?.fields.map((field) => [field.key, field.input])).toEqual([["status_key", "appointment_status"]]);
    expect(spec?.params.safeParse({ status_key: "on_the_way" }).success).toBe(true);
    expect(spec?.params.safeParse({}).success).toBe(false); // a status is chosen: the main ones have their own triggers
    expect(spec?.params.safeParse({ status_key: " on_the_way" }).success).toBe(false);
    expect(spec?.params.safeParse({ status_key: "on_the_way", extra: 1 }).success).toBe(false);
  });
  test("it says the status's name, or that the client does not have it, never its key", () => {
    expect(spec?.describe({ status_key: "on_the_way" }, names)).toBe('An appointment\'s status changes to "On the way"');
    expect(spec?.describe({ status_key: "arrived" }, names)).toBe("An appointment's status changes to a status this client does not have");
    expect(spec?.describe({ status_key: "on_the_way" })).toBe("An appointment's status changes to one chosen status");
  });
});

// What a trigger's params hold is matched exactly in SQL (params <@ match), so a schema may refuse a value but never change it (EN20).
const TRIGGER_SAMPLES: [string, unknown][] = [
  ["contact.created", {}],
  ["contact.tag_added", { tag: "vip" }],
  ["contact.tag_added", {}],
  ["contact.tag_removed", { tag: "old" }],
  ["contact.score_changed", {}], // Task 71
  ["opportunity.stage_entered", { pipeline_key: "sales", stage_key: "won" }],
  ["opportunity.stage_entered", { stage_kind: "won" }],
  ["opportunity.stage_entered", { pipeline_key: "sales", stage_kind: "open" }],
  ["opportunity.stale", { days: 14 }],
  ["opportunity.stale", { days: 1, pipeline_key: "sales" }],
  ["opportunity.stale", { days: 365, pipeline_key: "sales", stage_key: "quote_sent" }],
  ["task.completed", {}],
  ["schedule", { daily_at: "07:00" }],
  ["schedule", { monthly_day: 28, at: "23:59" }],
  ["manual", {}],
  ["lead.received", {}],
  ["lead.received", { source: "webhook" }],
  ["lead.received", { source: "webhook", endpoint_id: 12 }],
  ["webhook.received", {}],
  ["webhook.received", { endpoint_id: 12 }],
  ["appointment.booked", {}],
  ["appointment.changed", {}],
  ["appointment.no_show", {}],
  ["appointment.completed", {}],
  ["appointment.cancelled", {}], // Task 101
  ["appointment.cancelled", { late: true }],
  ["appointment.status_changed", { status_key: "on_the_way" }], // Task R5d-4
  ["a2p.status_changed", {}],
  ["message.replied", {}],
  ["call.missed", {}],
  ["call.outcome", {}], // Task R4b-1
  ["call.outcome", { outcome: "booked", direction: "out" }],
  ["document.sent", {}],
  ["document.viewed", {}],
  ["document.signed", {}],
  ["document.declined", {}],
  ["referral.received", {}],
  ["partner.commission_earned", {}],
  ["payment.received", {}],
  ["payment.failed", {}],
  ["payment.refunded", {}],
  ["invoice.paid", {}],
  ["invoice.sent", {}],
  ["invoice.sent", { include_open: true }], // Task 101 (C101)
  ["invoice.overdue", {}],
  ["invoice.voided", {}],
  ["invoice.viewed", {}],
  ["invoice.created", {}], // Task 35
  ["estimate.sent", {}], // Task 36
  ["estimate.accepted", {}],
  ["estimate.declined", {}],
  ["estimate.expired", {}],
  ["estimate.viewed", {}], // Task 101
  ["subscription.created", {}], // Task 37
  ["subscription.cancelled", {}],
  ["subscription.charge_upcoming", {}],
  ["subscription.renewal_notice", { days_before: 30 }], // Task 100b
  ["subscription.renewal_notice", { days_before: 30, interval: "year" }],
  ["agency.payment_failed", {}], // Task 25
  ["agency.payment_received", {}], // Task 101
  ["review.received", {}],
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
  // a product's own name keeps its own spelling (n8n in lower case, Google Ads with two capitals)
  for (const option of options) if (option !== "n8n" && option !== "google_ads") expect(OPTION_WORDS[option], option).toMatch(/^[A-Z][a-z]+( [a-z]+)*$/);
  expect(OPTION_WORDS.opportunity).toBe("Deal");
});

describe("other workflows and calculations (Task 76)", () => {
  test("workflow.start, workflow.remove and calc are internal steps in the Records group", () => {
    for (const kind of ["workflow.start", "workflow.remove", "calc"]) {
      expect(actionSpec(kind), kind).toMatchObject({ connector: "core", group: "Records", delivery: "internal" });
      expect(actionSpec(kind)?.sends, kind).toBeUndefined();
    }
    // a workflow that cannot take them leaves a task; a removal or a calculation that fails stops the run
    expect([actionSpec("workflow.start")?.defaultOnFail, actionSpec("workflow.remove")?.defaultOnFail, actionSpec("calc")?.defaultOnFail]).toEqual(["task", "stop", "stop"]);
    // "Add to another workflow" is one select of the client's workflows; "Remove from" is the same select with this, all others and all
    expect(actionSpec("workflow.start")?.fields).toEqual([expect.objectContaining({ key: "workflow", input: "workflow" })]);
    expect(actionSpec("workflow.remove")?.fields).toEqual([expect.objectContaining({ key: "from", input: "workflow" })]);
    // three selects and a number: the record, a number, money or date field, the operation, and the amount
    expect(actionSpec("calc")?.fields.map((f) => [f.key, f.input, f.options])).toEqual([
      ["object", "select", ["contact", "deal"]],
      ["field", "field", ["number", "money", "date"]],
      ["op", "select", ["add", "subtract", "multiply", "divide", "add_days", "add_months", "add_years", "subtract_days", "subtract_months", "subtract_years"]],
      ["amount", "number", undefined],
    ]);
  });

  test("a workflow is named by a key or an id; removal also takes this one, all others or all", () => {
    const start = actionSpec("workflow.start")?.params;
    const remove = actionSpec("workflow.remove")?.params;
    const ok = (params: typeof start, value: unknown) => params?.safeParse(value).success;
    expect(ok(start, { workflow: { key: "nurture" } })).toBe(true);
    expect(ok(start, { workflow: { id: 12 } })).toBe(true);
    for (const bad of [{}, { workflow: "this" }, { workflow: { id: 1.5 } }, { workflow: { key: "Nurture Flow" } }, { workflow: { key: "a", id: 1 } }]) expect(ok(start, bad), JSON.stringify(bad)).toBe(false);
    for (const from of ["this", "other_runs", "all_others", "all", { key: "nurture" }, { id: 3 }]) expect(ok(remove, { from }), JSON.stringify(from)).toBe(true);
    for (const from of ["others", { id: -1 }, null]) expect(ok(remove, { from }), JSON.stringify(from)).toBe(false);
    const first = (value: unknown) => {
      const result = start?.safeParse(value);
      return result?.success === false ? result.error.issues[0]?.message : "accepted";
    };
    expect(first({})).toBe("Choose a workflow");
  });

  test("a calculation takes a number of 0 or more, whole for dates, and never divides by 0", () => {
    const params = actionSpec("calc")?.params;
    const first = (value: unknown) => {
      const result = params?.safeParse(value);
      return result?.success === false ? result.error.issues[0]?.message : "accepted";
    };
    const step = { object: "contact", field: "balance", op: "add" };
    expect(first({ ...step, amount: 0.25 })).toBe("accepted");
    expect(first({ ...step, amount: -5 })).toBe("Use a number of 0 or more");
    expect(first({ ...step, amount: 1e21 })).toBe("That is too large");
    expect(first({ ...step, amount: 1e-7 })).toBe("Use at most 6 decimal places");
    expect(first({ ...step, op: "divide", amount: 0 })).toBe("A number cannot be divided by 0");
    expect(first({ ...step, op: "add_months", amount: 1.5 })).toBe("Use a whole number of days, months or years");
    expect(first({ ...step, amount: { field: "deposit" } })).toBe("accepted");
    expect(first({ object: "contact", op: "add", amount: 1 })).toBe("Choose a field");
    expect(first({ ...step, op: "plus", amount: 1 })).toBe("Choose what to do");
  });

  test("their sentences name the workflow and the field when the builder knows them", () => {
    const names = {
      field: (object: string, key: string) => (object === "contact" && key === "next_service_date" ? { label: "Next service date", type: "date" } : object === "opportunity" && key === "balance" ? { label: "Balance", type: "money" } : undefined),
      workflow: (ref: { key: string } | { id: number }) => ("id" in ref && ref.id === 7 ? "Reminders" : "key" in ref && ref.key === "nurture" ? "Nurture" : undefined),
    };
    expect(actionSpec("workflow.start")?.describe({ workflow: { id: 7 } }, names)).toBe('Add them to the workflow "Reminders"');
    expect(actionSpec("workflow.start")?.describe({ workflow: { id: 8 } })).toBe("Add them to another workflow");
    expect(actionSpec("workflow.remove")?.describe({ from: { key: "nurture" } }, names)).toBe('Remove them from the workflow "Nurture"');
    expect(actionSpec("workflow.remove")?.describe({ from: "this" })).toBe("Remove them from this workflow");
    expect(actionSpec("workflow.remove")?.describe({ from: "other_runs" })).toBe("End their other runs of this workflow"); // Task 100 fix round 1
    expect(actionSpec("workflow.remove")?.describe({ from: "all_others" })).toBe("Remove them from every other workflow");
    expect(actionSpec("workflow.remove")?.describe({ from: "all" })).toBe("Remove them from every workflow, this one too");
    expect(actionSpec("calc")?.describe({ object: "contact", field: "next_service_date", op: "add_months", amount: 6 }, names)).toBe("Add 6 months to Next service date");
    expect(actionSpec("calc")?.describe({ object: "deal", field: "balance", op: "add", amount: 5_000 }, names)).toBe("Add $50.00 to Balance");
    // without the builder's names the key is read as words
    expect(actionSpec("calc")?.describe({ object: "contact", field: "next_service_date", op: "add_months", amount: 6 })).toBe("Add 6 months to next service date");
  });

  // EN32b (Task 83): call.missed is the one call trigger. The send gate's text-back block (gate 1) reads the workflow's trigger kinds
  // (call.* but call.outcome) and, for a run that "Add to another workflow" started from a call-started run, enrollments.from_call
  // (calls.test.sql). Task R4b-1: After a call (call.outcome) texts under the normal consent rules, so it is no call trigger there and the
  // publish check (calls_outbound.test.sql holds the gate's side).
  test("call.missed is the only call trigger, and it counts as one for the text-back block (EN32b); After a call is not one", () => {
    const isCall = (spec: { kind: string; call?: true }) => !!spec.call || spec.kind.startsWith("call.");
    expect(TRIGGERS.filter(isCall).map((spec) => [spec.kind, spec.call])).toEqual([["call.missed", true], ["call.outcome", undefined]]);
    expect(triggerSpec("call.missed")).toMatchObject({ label: "Missed call", subjects: ["contact"], vars: ["caller"] });
    expect(triggerSpec("call.outcome")).toMatchObject({ label: "After a call", subjects: ["contact"], vars: ["caller", "outcome"] });
    expect(triggerSpec("call.outcome")?.describe({ outcome: "booked", direction: "out" })).toBe(`A call's outcome is set to "Booked" (calls made only)`);
    expect(triggerSpec("call.outcome")?.help).toBe(
      "Starts when someone chooses a call's outcome, once the call has ended. Changing the outcome within 15 minutes starts it again with the new one. A call's length counts the time it rang too.",
    );
  });
});
