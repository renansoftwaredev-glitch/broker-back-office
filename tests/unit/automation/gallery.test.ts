import { expect, test, vi } from "vitest";
import { listTriggers, triggerSpec } from "@/lib/automation/catalog";
import { parseDefinition, walkNodes } from "@/lib/automation/definition";
import {
  describeDefinition, EVERY_BUSINESS, galleryFor, galleryFrom, type GalleryPack, latestPacks, packTemplateKeys, recordNeeds, startsWords, stepCountWords, whenWords,
} from "@/lib/automation/gallery";
import { publishErrors } from "@/lib/automation/publish-check";
import { TOOL_WORDS } from "@/lib/funding/claims";
import { loadAllPacks } from "@/lib/packs/load";

// The template gallery (engine Task 80): every pack's templates, one entry per key, read in sentences, for any client to add later.
// Today's templates are packs/shared/workflows.json (speed_to_lead, and Task 23's appointment reminders, no-show rebook, review request and
// daily summary, in every base) and the AI agency overlay's two checklists.

// The packs as the packs table holds them: key, name and the whole (merged) definition.
const filePacks = (): GalleryPack[] => loadAllPacks().map((pack) => ({ key: pack.key, name: pack.name, definition: pack }));

// words, never codes such as send_sms, contact.tag_added or NO_CONSENT. A value in quotes is the template's own text (a tag such as "web_lead",
// an email's subject), shown as it is written.
const CODE = /\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z_]+\b|\b[A-Z]{2,}_[A-Z_]+\b|\{\{|\}\}/;
const unquoted = (text: string) => text.replace(/"[^"]*"/g, '""');

// A template that passes the strict schema and the publish checks, for the packs that have none today (EN82's funding and credit repair).
const checkTemplate = (name: string, tag: string) => ({
  name,
  definition: {
    schema: 1,
    triggers: [{ id: "t_fund0001", kind: "contact.tag_added", params: { tag } }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_task0001", type: "action", kind: "create_task", params: { title: "Check where the file stands" } }],
  },
});
// the packs with one more template in a pack's definition
function withTemplate(packs: GalleryPack[], packKey: string, key: string, template: unknown): GalleryPack[] {
  return packs.map((pack) => {
    if (pack.key !== packKey) return pack;
    const definition = pack.definition as { workflows?: Record<string, unknown> };
    return { ...pack, definition: { ...definition, workflows: { ...definition.workflows, [key]: template } } };
  });
}

// Task 92-10b fix round 1 (M3): a "Workflow trigger" condition reads the trigger's sentence quoted and in lower case, as the builder does
test("describeDefinition quotes the trigger's sentence in a Workflow trigger condition", () => {
  const def = parseDefinition(
    {
      schema: 1,
      triggers: [{ id: "t_tag00001", kind: "contact.tag_added", params: { tag: "vip" } }, { id: "t_manual01", kind: "manual", params: {} }],
      nodes: [
        {
          id: "n_branch01",
          type: "if_else",
          branches: [
            { label: "VIP", when: { any: [{ all: [{ field: "run.trigger", op: "eq", value: "t_tag00001" }] }] }, nodes: [{ id: "n_note0001", type: "action", kind: "add_note", params: { text: "Tagged" } }] },
            { label: "Gone", when: { any: [{ all: [{ field: "run.trigger", op: "neq", value: "t_gone0001" }] }] }, nodes: [] },
          ],
          else: [],
        },
      ],
    },
    "draft",
  );
  expect(def.ok).toBe(true);
  if (!def.ok) return;
  const lines = describeDefinition(def.def).steps;
  expect(lines[0]).toBe('If workflow trigger is “the tag "vip" is added to a contact”: add the note "Tagged"');
  expect(lines[1]).toBe("If workflow trigger is not a trigger it no longer has: go on");
});

test("a shared template appears once, under For every business", () => {
  const packs = filePacks();
  const gallery = galleryFrom(packs);
  const speed = gallery.filter((t) => t.key === "speed_to_lead");
  expect(speed).toHaveLength(1);
  expect(speed[0]).toMatchObject({ name: "Speed to lead", category: EVERY_BUSINESS, packKeys: packs.map((p) => p.key).sort() });
  expect(EVERY_BUSINESS).toBe("For every business");
  // its connectors, as a publish computes them
  expect(speed[0]!.needs).toEqual(["webhooks", "email_provider", "sms_provider"]); // Task 100b: its email goes first
  // For every business comes first, then the packs by name; inside a category, by name
  expect(gallery.map((t) => [t.category, t.name])).toEqual([
    [EVERY_BUSINESS, "Answer a missed call"],
    [EVERY_BUSINESS, "Appointment reminders"],
    [EVERY_BUSINESS, "Call when an estimate is opened"], // Task 101
    [EVERY_BUSINESS, "Daily summary"],
    [EVERY_BUSINESS, "Estimate follow-up"], // Task 36
    [EVERY_BUSINESS, "Failed payment recovery"], // Task 37
    [EVERY_BUSINESS, "Invoice chaser"],
    [EVERY_BUSINESS, "Invoice reminders"],
    [EVERY_BUSINESS, "No-show rebook"],
    [EVERY_BUSINESS, "Payment receipt"],
    [EVERY_BUSINESS, "Payment recovered"],
    [EVERY_BUSINESS, "Plan change ends the old plan"],
    [EVERY_BUSINESS, "Reply to new reviews"],
    [EVERY_BUSINESS, "Review request"],
    [EVERY_BUSINESS, "Speed to lead"],
    [EVERY_BUSINESS, "Subscription renewal reminder"],
    [EVERY_BUSINESS, "Tell the team about a low-star review"], // Task 101
    [EVERY_BUSINESS, "Tell the team about a reply"], // Task 100c
    [EVERY_BUSINESS, "Win-back, 2 emails"], // Task R6b-2
    [EVERY_BUSINESS, "Yearly plan renewal notice"], // Task 100b
    ["AI agency", "A2P status on the onboarding deal"],
    ["AI agency", "Client payment failed: pay link, then a call"],
    ["AI agency", "Contract signed: deal won"],
    ["AI agency", "Onboarding stage checklists"],
    ["AI agency", "Prospecting, 3 emails"], // Task R6b-2
    ["AI agency", "Sales stage checklists"],
    ["Appointment-based business", "Book the next visit"], // Task 100c: the templates each pack was missing
    ["Appointment-based business", "Fill a late cancellation"], // Task 101
    ["B2B services and coaching", "Long-term nurture"],
    ["Funding brokerage", "Partner referral received"], // Task 94b
    ["High-ticket consult business", "Referral ask"], // the consult base's (the job-estimate base has its own)
    ["HVAC", "Seasonal tune-up reminder"],
    ["Job / estimate business", "Deposit when a job is won"],
    ["Job / estimate business", "Lost estimate win-back"],
    ["Job / estimate business", "On the way text"], // Task R5d-4
    ["Job / estimate business", "Payment link when a job is done"],
    ["Law firm", "Conflict check notice"],
    ["Membership business", "New member welcome"],
    ["Membership business", "Win back a lapsed member"],
    ["Roofing", "Storm check-in"],
  ]);
});

test("an industry template is listed under its pack's name", () => {
  const gallery = galleryFrom(filePacks());
  expect(gallery.find((t) => t.key === "agency_sales_checklists")).toMatchObject({ category: "AI agency", packKeys: ["ai-agency"] });
  // a template of one base is listed under that base's name, although the overlays built on it inherit it
  const packs = withTemplate(filePacks(), "job-estimate", "estimate_check", checkTemplate("Estimate check", "estimate_sent"));
  const estimate = galleryFrom(packs).find((t) => t.key === "estimate_check");
  expect(estimate).toMatchObject({ category: "Job / estimate business", packKeys: ["job-estimate"] });
  // a template every base has, given only the packs table's latest version of each pack (EN64)
  const old = { key: "hvac", name: "HVAC (old)", version: 1, definition: { archetype: "job-estimate" } };
  const latest = latestPacks([old, ...packs.map((p) => ({ ...p, version: 2 }))]);
  expect(latest.find((p) => p.key === "hvac")?.name).toBe("HVAC");
  expect(latest).toHaveLength(14); // med-spa joined in audit Task 1
});

test("every gallery template passes the strict schema and publish checks", () => {
  const packs = filePacks();
  const gallery = galleryFrom(packs);
  const keys = new Set(loadAllPacks().flatMap((pack) => Object.keys(pack.workflows ?? {})));
  expect(gallery.map((t) => t.key).sort()).toEqual([...keys].sort()); // none left out
  for (const template of gallery) {
    const parsed = parseDefinition(template.definition, "strict");
    expect(parsed.ok, template.key).toBe(true);
    if (parsed.ok) expect(publishErrors(parsed.def), template.key).toEqual([]);
    expect(template.steps.length).toBeGreaterThan(0);
  }
});

// Cleanup round 1 (M5): a stored template today's checks refuse cannot be added, so the gallery leaves it out, and says so in the log with
// a code and ids only (a newer publish check, or a database holding a pack the files no longer match, would otherwise hide it silently).
test("a template the checks refuse is left out and logged with a code and ids only", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const packs = filePacks();
    galleryFrom(packs);
    expect(log).not.toHaveBeenCalled(); // the shipped packs: nothing refused
    const broken = { ...checkTemplate("Broken", "x"), definition: { ...checkTemplate("Broken", "x").definition, nodes: [{ id: "n_task0001", type: "action", kind: "create_task", params: {} }] } };
    expect(galleryFrom(withTemplate(packs, "hvac", "broken_one", broken)).map((t) => t.key)).not.toContain("broken_one");
    expect(log).toHaveBeenLastCalledWith("gallery", { code: "TEMPLATE_REFUSED", ids: ["hvac", "broken_one"] });
    const unpublishable = checkTemplate("Unpublishable", "x");
    unpublishable.definition.nodes = [{ id: "n_task0001", type: "action", kind: "create_task", params: { title: "Hi {{owner.name}}" } }];
    expect(galleryFrom(withTemplate(packs, "hvac", "owner_name", unpublishable)).map((t) => t.key)).not.toContain("owner_name");
    expect(log).toHaveBeenLastCalledWith("gallery", { code: "TEMPLATE_REFUSED", ids: ["hvac", "owner_name"] });
    // a key the workflows table would refuse
    expect(galleryFrom(withTemplate(packs, "hvac", "Bad-Key", checkTemplate("Bad key", "x"))).map((t) => t.key)).not.toContain("Bad-Key");
    expect(log).toHaveBeenLastCalledWith("gallery", { code: "TEMPLATE_REFUSED", ids: ["hvac", "Bad-Key"] });
    expect(log).toHaveBeenCalledTimes(3);
    // nothing but the code and the ids: no template text, no definition
    for (const [where, detail] of log.mock.calls) expect([where, Object.keys(detail as object).sort()]).toEqual(["gallery", ["code", "ids"]]);
  } finally {
    log.mockRestore();
  }
});

// Cleanup round 1 (M3): the card's count says what its preview cannot show as lines of their own (a step inside a wait shares the wait's line)
test("the step count says how many steps sit inside other steps", () => {
  const gallery = galleryFrom(filePacks());
  expect(stepCountWords(gallery.find((t) => t.key === "speed_to_lead")!.definition)).toBe("28 steps, 17 of them inside 5 waits"); // Task 100b; fix round 1: a first-stage check in each wait
  expect(stepCountWords(gallery.find((t) => t.key === "agency_sales_checklists")!.definition)).toBe("1 step");
  const def = (nodes: unknown[]) => {
    const parsed = parseDefinition({ schema: 1, triggers: [{ id: "t_man00001", kind: "manual", params: {} }], nodes }, "draft");
    if (!parsed.ok) throw new Error("fixture");
    return parsed.def;
  };
  const note = (id: string) => ({ id, type: "action", kind: "add_note", params: { text: "x" } });
  const replyWait = (id: string, inside: unknown[]) => ({ id, type: "wait", wait: { kind: "event", event: "message.replied", timeout_minutes: 60, on_timeout: inside } });
  expect(stepCountWords(def([note("n_note0001"), note("n_note0002")]))).toBe("2 steps");
  expect(stepCountWords(def([replyWait("n_wait0001", [note("n_note0001")]), replyWait("n_wait0002", [note("n_note0002"), note("n_note0003")])]))).toBe("5 steps, 3 of them inside 2 waits");
  const branch = { id: "n_if000001", type: "if_else", branches: [{ label: "A", when: { any: [{ all: [] }] }, nodes: [note("n_note0004")] }], else: [replyWait("n_wait0003", [note("n_note0005")])] };
  const split = { id: "n_split001", type: "split", paths: [{ label: "A", percent: 50, nodes: [note("n_note0006")] }, { label: "B", percent: 50, nodes: [] }] };
  // a step inside a wait inside an if/else is inside the if/else
  expect(stepCountWords(def([branch, split]))).toBe("6 steps, 4 of them inside an if/else and a split");
  const failing = { id: "n_task0001", type: "action", kind: "create_task", params: { title: "x" }, on_fail: { mode: "path", nodes: [note("n_note0007")] } };
  expect(stepCountWords(def([failing, replyWait("n_wait0004", [note("n_note0008")]), branch]))).toBe("8 steps, 5 of them inside a step's failure path, a wait and an if/else");
  expect(stepCountWords(def([]))).toBe("No steps");
});

// Cleanup round 1 (M4): "Starts when" leads only a sentence that is a clause; any other ("No stage change for 3 days…", "Every day at…",
// "You start it from a contact", or a trigger's label when its settings do not read) gets a neutral lead. One sample of every registered
// trigger, so a trigger a later task registers is read here too: add its sample, and its line shows how its templates will read.
const TRIGGER_SAMPLES: Record<string, { params: unknown; reads: string }> = {
  "contact.created": { params: {}, reads: "Starts when a contact is created." },
  "contact.tag_added": { params: { tag: "vip" }, reads: 'Starts when the tag "vip" is added to a contact.' },
  "contact.tag_removed": { params: {}, reads: "Starts when any tag is removed from a contact." },
  "contact.score_changed": { params: {}, reads: "Starts when a contact's score changes." }, // Task 71
  "opportunity.stage_entered": { params: { stage_kind: "won" }, reads: "Starts when a deal is won in any pipeline." },
  "opportunity.stale": { params: { days: 3 }, reads: "Trigger: No stage change for 3 days in any pipeline." },
  "task.completed": { params: {}, reads: "Starts when a task is marked done." },
  schedule: { params: { daily_at: "07:00" }, reads: "Trigger: Every day at 7:00 AM." },
  manual: { params: {}, reads: "Trigger: You start it from a contact." },
  "lead.received": { params: {}, reads: "Starts when a new lead arrives." },
  "webhook.received": { params: { endpoint_id: 4 }, reads: "Starts when one chosen webhook receives a delivery." },
  "appointment.booked": { params: {}, reads: "Starts when an appointment is booked." },
  "appointment.changed": { params: {}, reads: "Starts when an appointment's time changes." },
  "appointment.no_show": { params: {}, reads: "Starts when an appointment is marked no-show." },
  "appointment.completed": { params: {}, reads: "Starts when an appointment is marked completed." },
  "appointment.status_changed": { params: { status_key: "on_the_way" }, reads: "Starts when an appointment's status changes to one chosen status." }, // Task R5d-4
  "appointment.cancelled": { params: { late: true }, reads: "Starts when an appointment is cancelled less than 2 days ahead." }, // Task 101
  "a2p.status_changed": { params: {}, reads: "Starts when the texting registration changes status." },
  "message.replied": { params: {}, reads: "Starts when a contact replies." },
  "call.missed": { params: {}, reads: "Starts when a call to one of your numbers is not answered." },
  "call.outcome": { params: {}, reads: "Starts when a call's outcome is chosen." },
  "document.sent": { params: {}, reads: "Starts when a document is sent for signature." },
  "document.viewed": { params: {}, reads: "Starts when the signer opens a document sent for signature." },
  "document.signed": { params: {}, reads: "Starts when a document sent for signature is signed." },
  "document.declined": { params: {}, reads: "Starts when a signer declines to sign a document sent for signature." },
  "referral.received": { params: {}, reads: "Starts when a partner sends a referral." },
  "partner.commission_earned": { params: {}, reads: "Starts when a partner earns a commission." },
  "payment.received": { params: {}, reads: "Starts when a payment is received." },
  "payment.failed": { params: {}, reads: "Starts when a payment fails." },
  "payment.refunded": { params: {}, reads: "Starts when a payment is refunded." },
  "invoice.paid": { params: {}, reads: "Starts when an invoice is paid in full." },
  "invoice.sent": { params: {}, reads: "Starts when an invoice is sent." },
  "invoice.overdue": { params: {}, reads: "Starts when an invoice is past its due date (checked every hour)." },
  "invoice.voided": { params: {}, reads: "Starts when an invoice is voided, here or at the payment provider." },
  "invoice.viewed": { params: {}, reads: "Starts when a customer opens an invoice for the first time." },
  "invoice.created": { params: {}, reads: "Starts when a repeating invoice makes its next invoice." },
  "estimate.sent": { params: {}, reads: "Starts when an estimate is sent." }, // Task 36
  "estimate.viewed": { params: {}, reads: "Starts when a customer opens an estimate for the first time." }, // Task 101
  "estimate.accepted": { params: {}, reads: "Starts when a customer accepts an estimate." },
  "estimate.declined": { params: {}, reads: "Starts when a customer declines an estimate." },
  "estimate.expired": { params: {}, reads: "Starts when an estimate passes its valid-until day unanswered." },
  "subscription.created": { params: {}, reads: "Starts when a subscription starts." }, // Task 37
  "subscription.cancelled": { params: {}, reads: "Starts when a subscription is cancelled." },
  "subscription.charge_upcoming": { params: {}, reads: "Starts when a subscription renews in 3 days." },
  "subscription.renewal_notice": { params: { days_before: 30, interval: "year" }, reads: "Starts when a yearly subscription renews in 30 days." }, // Task 100b
  "agency.payment_failed": { params: {}, reads: "Starts when a client's subscription payment to the agency fails." },
  "agency.payment_received": { params: {}, reads: "Starts when a client's subscription payment to the agency goes through." }, // Task 101
  "review.received": { params: {}, reads: "Starts when a new Google review comes in." },
};

test("the card reads every registered trigger's sentence plainly", () => {
  expect(listTriggers().map((spec) => spec.kind).sort()).toEqual(Object.keys(TRIGGER_SAMPLES).sort());
  for (const [kind, { params, reads }] of Object.entries(TRIGGER_SAMPLES)) {
    const spec = triggerSpec(kind)!;
    expect(startsWords([spec.describe(params)]), kind).toBe(reads);
    // a trigger whose settings do not read falls back to its label, which is never a clause
    expect(startsWords([spec.describe({ not: "valid" })]), kind).toBe(`Trigger: ${spec.label}.`);
  }
  // several triggers: any one of them starts it
  expect(startsWords(["A contact is created", "A new lead arrives"])).toBe("Starts when a contact is created, or a new lead arrives.");
  expect(startsWords(["A contact is created", "You start it from a contact"])).toBe("Triggers, any one of them: A contact is created. You start it from a contact.");
  expect(startsWords([])).toBe("No trigger.");
});

test("describeDefinition reads triggers and steps as sentences with no codes", () => {
  const speed = galleryFrom(filePacks()).find((t) => t.key === "speed_to_lead")!;
  expect(describeDefinition(speed.definition)).toEqual({
    triggers: ["A new lead arrives"],
    steps: [
      'Create the deal "[Contact first name] web lead"',
      'Add the tag "web_lead"',
      "Tell the assigned person with an email and an alert in the app",
      'Create the task "Call [Contact first name] about their re…", due now',
      'Send the email "[Business name] got your request"',
      'Send the text "Hi [Contact first name], this is [Busine…"',
      'Wait up to 30 minutes for a reply. If it does not come: if deal in its first stage is No: end the workflow, then otherwise: go on, then create the task "Call 2 of 6: [Contact first name] has no…", due now',
      'Wait up to 90 minutes for a reply. If it does not come: if deal in its first stage is No: end the workflow, then otherwise: go on, then create the task "Call 3 of 6: [Contact first name] has no…", due now',
      'Wait up to 22 hours for a reply. If it does not come: if deal in its first stage is No: end the workflow, then otherwise: go on, then send the text "Hi [Contact first name], [Business name]…", or the email "Still want help with your request?" when a text cannot go, then create the task "Call 4 of 6: [Contact first name] has no…", due now',
      'Wait up to 2 days for a reply. If it does not come: if deal in its first stage is No: end the workflow, then otherwise: go on, then send the email "Still need help, [Contact first name]?", then create the task "Call 5 of 6: [Contact first name] has no…", due now',
      'Wait up to 4 days for a reply. If it does not come: if deal in its first stage is No: end the workflow, then otherwise: go on, then create the task "Call 6 of 6, the last: [Contact first na…", due now',
    ],
  });
  expect({ triggers: speed.triggers, steps: speed.steps }).toEqual(describeDefinition(speed.definition));
  // a pipeline by its pack's name, never its key
  expect(galleryFrom(filePacks()).find((t) => t.key === "agency_onboarding_checklists")!.triggers).toEqual(["A deal enters any stage of the Onboarding pipeline"]);

  // every kind of step, with the names a pack gives its pipelines, stages and fields
  const def = parseDefinition(
    {
      schema: 1,
      triggers: [
        { id: "t_tag00001", kind: "contact.tag_added", params: { tag: "vip" } },
        { id: "t_stage0001", kind: "manual", params: {} },
      ],
      nodes: [
        { id: "n_move0001", type: "action", kind: "move_stage", params: { pipeline_key: "sales", stage_key: "quote_sent" } },
        { id: "n_field001", type: "action", kind: "set_field", params: { object: "contact", key: "last_service", value: "{{business.name}}" } },
        {
          id: "n_branch01",
          type: "if_else",
          branches: [{ label: "Big", when: { any: [{ all: [{ field: "deal.value_cents", op: "gte", value: 500000 }, { field: "contact.custom.last_service", op: "not_empty" }] }] }, nodes: [{ id: "n_note0001", type: "action", kind: "add_note", params: { text: "Big one" } }] }],
          else: [],
        },
        { id: "n_split001", type: "split", paths: [{ label: "A", percent: 50, nodes: [{ id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 1440 } }] }, { label: "B", percent: 50, nodes: [] }] },
        { id: "n_wait0002", type: "wait", wait: { kind: "recurring", weekdays: [2, 4], at: "09:00" } },
        { id: "n_wait0003", type: "wait", wait: { kind: "conditions", when: { any: [{ all: [{ field: "contact.tags", op: "contains", value: "paid" }] }] }, timeout_minutes: 2880, on_timeout: [] }, max_days: 3 },
        { id: "n_back0001", type: "go_to", target: "n_move0001", max: 2 },
        { id: "n_end00001", type: "exit" },
      ],
    },
    "strict",
  );
  expect(def.ok).toBe(true);
  if (!def.ok) return;
  const names = {
    pipeline: (key: string) => (key === "sales" ? { name: "Sales", stages: [{ key: "quote_sent", name: "Quote sent" }] } : undefined),
    field: (object: string, key: string) => (object === "contact" && key === "last_service" ? { label: "Last service", type: "date" } : undefined),
  };
  const read = describeDefinition(def.def, names);
  expect(read.triggers).toEqual(['The tag "vip" is added to a contact', "You start it from a contact"]);
  expect(read.steps).toEqual([
    "Move the deal to Quote sent in the Sales pipeline",
    'Set Last service on the contact to "[Business name]"',
    "If deal value is at least $5,000.00 and last service is not empty: add the note \"Big one\"",
    "Otherwise: go on",
    "A (50% of contacts): wait 1 day",
    "B (50% of contacts): go on",
    "Wait until the next Tuesday or Thursday at 9:00 AM (contact's time zone)",
    'Wait until tags include "paid", for up to 2 days',
    "Go back to step 1 (Move the deal to a stage), at most 2 times",
    "End the workflow",
  ]);
  for (const line of [...read.triggers, ...read.steps]) expect(unquoted(line), line).not.toMatch(CODE);
});

test("no template the gallery shows names AI or a tool", () => {
  const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = new RegExp(`(?<![\\p{L}\\p{N}])(?:${["llm", ...TOOL_WORDS].map(escape).join("|")})(?![\\p{L}\\p{N}])`, "iu");
  for (const template of galleryFrom(filePacks())) {
    const sent = walkNodes(template.definition).flatMap(({ node }) => (node.type === "action" ? Object.values(node.params as Record<string, unknown>).filter((v) => typeof v === "string") : []));
    for (const text of [template.name, ...template.triggers, ...template.steps, ...sent]) expect(text, template.key).not.toMatch(words);
  }
});

// EN82: funding talk never goes to another client's customers, so the funding and credit-repair packs' templates are theirs alone.
test("the funding and credit repair templates show only for clients on that pack; every other pack's show for everyone", () => {
  let packs = withTemplate(filePacks(), "funding", "funding_status_check", checkTemplate("Funding status check", "funded"));
  packs = withTemplate(packs, "credit-repair", "dispute_check", checkTemplate("Dispute check", "disputed"));
  const keys = (packKey: string | null) => galleryFor(packs, packKey).map((t) => t.key);
  expect(keys("funding")).toEqual(expect.arrayContaining(["speed_to_lead", "agency_sales_checklists", "funding_status_check"]));
  expect(keys("funding")).not.toContain("dispute_check");
  expect(keys("credit-repair")).toContain("dispute_check");
  expect(keys("credit-repair")).not.toContain("funding_status_check");
  for (const other of ["hvac", "ai-agency", null]) {
    expect(keys(other)).toEqual([
      "missed_call_text_back", "appointment_reminders", "estimate_viewed_nudge", "daily_digest", "estimate_follow_up", "failed_payment", "invoice_chaser", "invoice_reminders", "no_show_rebook",
      "payment_receipt", "payment_recovered", "plan_change", "review_reply", "review_request", "speed_to_lead", "subscription_reminder", "low_star_review_alert", "reply_alert",
      "winback_2", "renewal_notice_annual", "agency_a2p_status",
      "agency_dunning", "agency_contract_signed", "agency_onboarding_checklists", "prospecting_3", "agency_sales_checklists", "second_visit_rebook", "late_cancel_refill", "lead_nurture", "referral_ask",
      "seasonal_tune_up", "deposit_on_won", "win_back_lost", "on_the_way", "payment_link_on_complete", "conflict_check_notice", "member_welcome", "win_back_lapsed", "storm_check_in",
    ]);
  }
  expect(galleryFor(packs, "funding").find((t) => t.key === "funding_status_check")?.category).toBe("Funding brokerage");
});

test("a client whose own pack has its own version of a template adds that version", () => {
  const own = checkTemplate("Speed to lead", "funding_lead");
  const packs = withTemplate(filePacks(), "funding", "speed_to_lead", own);
  const forFunding = galleryFor(packs, "funding").find((t) => t.key === "speed_to_lead")!;
  expect(forFunding.definition.triggers[0]?.params).toEqual({ tag: "funding_lead" });
  // every other client keeps the shared one, never the funding pack's
  expect(galleryFor(packs, "hvac").find((t) => t.key === "speed_to_lead")!.definition.triggers[0]?.kind).toBe("lead.received");
  expect(galleryFor(packs, null).find((t) => t.key === "speed_to_lead")!.category).toBe(EVERY_BUSINESS);

  // a key the funding pack and the HVAC pack each have: every other client gets HVAC's, listed under HVAC, never funding's
  let shared = withTemplate(filePacks(), "funding", "lead_check", checkTemplate("Lead check", "funding_tag"));
  shared = withTemplate(shared, "hvac", "lead_check", checkTemplate("Lead check", "hvac_tag"));
  for (const packKey of ["plumbing", "hvac", null]) {
    const check = galleryFor(shared, packKey).find((t) => t.key === "lead_check")!;
    expect(check).toMatchObject({ category: "HVAC", packKeys: ["funding", "hvac"] });
    expect(check.definition.triggers[0]?.params).toEqual({ tag: "hvac_tag" });
  }
  expect(galleryFor(shared, "funding").find((t) => t.key === "lead_check")!.definition.triggers[0]?.params).toEqual({ tag: "funding_tag" });
  // the client's own version, when today's checks refuse it, gives way to the one every other client gets (and the refusal is logged)
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const broken = withTemplate(shared, "funding", "lead_check", { name: "Lead check", definition: { schema: 1, triggers: [], nodes: [] } });
    expect(galleryFor(broken, "funding").find((t) => t.key === "lead_check")!.definition.triggers[0]?.params).toEqual({ tag: "hvac_tag" });
    expect(log).toHaveBeenCalledWith("gallery", { code: "TEMPLATE_REFUSED", ids: ["funding", "lead_check"] });
  } finally {
    log.mockRestore();
  }
});

test("Needs for this client name a pipeline, stage or field it lacks by the pack's names", () => {
  const onboarding = galleryFrom(filePacks()).find((t) => t.key === "agency_onboarding_checklists")!;
  expect(recordNeeds(onboarding, { pipelines: [], fields: [] })).toEqual(["This client has no Onboarding pipeline: choose one of its own in the workflow"]);
  expect(recordNeeds(onboarding, { pipelines: [{ key: "delivery", stages: [] }], fields: [] })).toEqual([]);
  // a deal made with no pipeline named goes to the client's first one, so it needs one
  const speed = galleryFrom(filePacks()).find((t) => t.key === "speed_to_lead")!;
  expect(recordNeeds(speed, { pipelines: [], fields: [] })).toEqual(["Add a pipeline in Settings → Pipelines"]);
  expect(recordNeeds(speed, { pipelines: [{ key: "sales", stages: ["new"] }], fields: [] })).toEqual([]);

  const steps = {
    name: "Mark the visit",
    definition: {
      schema: 1,
      triggers: [{ id: "t_stage0001", kind: "opportunity.stage_entered", params: { pipeline_key: "sales", stage_key: "won" } }],
      settings: { subject: "opportunity", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [
        { id: "n_field001", type: "action", kind: "set_field", params: { object: "opportunity", key: "last_service", value: "today" } },
        { id: "n_calc0001", type: "action", kind: "calc", params: { object: "contact", field: "visits", op: "add", amount: 1 } },
        { id: "n_if000001", type: "if_else", branches: [{ label: "A", when: { any: [{ all: [{ field: "contact.custom.tier", op: "is_empty" }] }] }, nodes: [] }], else: [] },
      ],
    },
  };
  const packs = withTemplate(filePacks(), "ai-agency", "mark_visit", steps).map((pack) => {
    if (pack.key !== "ai-agency") return pack;
    const definition = pack.definition as { fields: unknown[] };
    const fields = [
      { object: "opportunity", key: "last_service", label: "Last service", type: "date", required: false },
      { object: "contact", key: "visits", label: "Visits", type: "number", required: false },
      { object: "contact", key: "tier", label: "Tier", type: "text", required: false },
    ];
    return { ...pack, definition: { ...definition, fields: [...definition.fields, ...fields] } };
  });
  const visit = galleryFrom(packs).find((t) => t.key === "mark_visit")!;
  expect(recordNeeds(visit, { pipelines: [{ key: "sales", stages: ["open"] }], fields: [{ object: "contact", key: "visits" }] })).toEqual([
    "This client's Sales pipeline has no Won stage: choose one in the workflow",
    "This client has no deal field Last service: add it in Settings → Fields, or choose another in the workflow",
    "This client has no contact field Tier: add it in Settings → Fields, or choose another in the workflow",
  ]);
  for (const line of recordNeeds(visit, { pipelines: [], fields: [] })) expect(line).not.toMatch(CODE);
});

// Task 95b: a list row says what starts the workflow in one line, the "When …" part first, never a code
test("a list row reads its triggers as one When sentence", () => {
  expect(whenWords(["A new lead arrives"])).toBe("When a new lead arrives");
  expect(whenWords(["A contact is created", "You start it from a contact"])).toBe("When a contact is created, or you start it from a contact");
  expect(whenWords(["Every day at 7:00 AM"])).toBe("Every day at 7:00 AM");
  expect(whenWords(["Every day at 7:00 AM", "A contact replies"])).toBe("Every day at 7:00 AM, or a contact replies");
  expect(whenWords(["The A2P texting registration changes status."])).toBe("When the A2P texting registration changes status");
  expect(whenWords([])).toBe("Nothing starts it yet");
});

// 95-1 review M3: the list counts the ready-made workflows not added from one pack row, by key, without building every card
test("packTemplateKeys lists a pack's template keys, leaving out empty and unreadable ones", () => {
  const definition = { workflows: { speed_to_lead: { name: "Speed to lead", definition: {} }, gone: null, review_ask: { name: "Review ask", definition: {} } } };
  expect(packTemplateKeys({ key: "hvac", name: "HVAC", definition })).toEqual(["speed_to_lead", "review_ask"]);
  expect(packTemplateKeys({ key: "hvac", name: "HVAC", definition: "not a pack" })).toEqual([]);
});

// 95-3 review m7: a ready-made workflow built on the agency's billing (its trigger or a step) is only for the agency's own client
test("agencyOnly names the templates that need the agency's own client", async () => {
  const { agencyOnly } = await import("@/lib/automation/gallery");
  const templates = galleryFor(filePacks(), "hvac");
  expect(templates.filter(agencyOnly).map((t) => t.key)).toEqual(["agency_dunning", "prospecting_3"]); // Task R6b-2: prospecting emails too
});

// 95-3 re-review nit: the list's "n more ready-made workflows" leaves the agency-only templates out for a client that is not the agency's own
test("agencyOnlyKeys names a pack's templates that need the agency's own client, without the strict checks", async () => {
  const { agencyOnlyKeys } = await import("@/lib/automation/gallery");
  const agency = filePacks().find((pack) => pack.key === "ai-agency")!;
  expect(agencyOnlyKeys(agency)).toEqual(["agency_dunning", "prospecting_3"]);
  expect(agencyOnlyKeys(filePacks().find((pack) => pack.key === "hvac")!)).toEqual([]);
  expect(agencyOnlyKeys({ key: "x", name: "X", definition: "not a pack" })).toEqual([]);
});
