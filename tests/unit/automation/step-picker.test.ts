import { expect, test } from "vitest";
import { listActions } from "@/lib/automation/catalog";
import type { WorkflowNode } from "@/lib/automation/definition";
import { stepLabel } from "@/lib/automation/describe";
import { AGENCY_ONLY, oftenNext, type PickerFacts, pickTitle, searchStepPicks, STEP_GROUPS, stepPicks } from "@/lib/automation/step-picker";

// Task 95i: "Add a step" lists every step in plain words by job, finds one by the words people use, suggests what often comes next and
// says in a sentence what a step still needs.
const ready: PickerFacts = { connected: ["webhooks", "google"], email: true, sms: true, sending: { email_provider: "resend", sms_provider: "twilio" }, subject: "contact", agencyOwn: true, ai: "ready" };
const fresh: PickerFacts = { connected: [], email: false, sms: false, sending: { email_provider: null, sms_provider: "twilio" }, subject: "contact", agencyOwn: false, ai: "addon" };

test("every action of the catalog and every step that shapes the flow has words, in the order of the groups", () => {
  const picks = stepPicks(ready);
  const choices = picks.map((p) => p.choice);
  for (const spec of listActions()) expect(choices, spec.kind).toContain(`action:${spec.kind}`);
  expect(choices).toEqual(expect.arrayContaining(["wait", "if_else", "split", "go_to", "exit"]));
  for (const pick of picks) {
    expect(STEP_GROUPS).toContain(pick.group);
    expect(`${pick.title} ${pick.does}`, pick.choice).not.toMatch(/\b[a-z]+_[a-z_]+\b|GHL|GoHighLevel|HighLevel/);
    expect(pick.does, pick.choice).toMatch(/^[A-Z].*\.$/);
  }
  const groups = picks.map((p) => STEP_GROUPS.indexOf(p.group));
  expect(groups).toEqual([...groups].sort((a, b) => a - b));
  expect(picks[0]).toMatchObject({ choice: "action:send_sms", title: "Send a text", need: null });
  expect(pickTitle("action:add_tag")).toBe("Add a tag");
});

// Task 92-10b (C82, C103): a step's card says the name the picker gave it ("Wait for approval", "Send a text")
test("every step's card name is its title in the picker", () => {
  for (const pick of stepPicks(ready)) {
    const node = pick.choice.startsWith("action:") ? { type: "action", kind: pick.choice.slice("action:".length) } : { type: pick.choice };
    expect(stepLabel(node as WorkflowNode), pick.choice).toBe(pick.title);
  }
});

test("a search reads titles, sentences and the words people use", () => {
  const picks = stepPicks(ready);
  const titles = (term: string) => searchStepPicks(picks, term).map((p) => p.title);
  expect(titles("sms")).toContain("Send a text");
  expect(titles("label")).toEqual(["Add a tag", "Remove a tag"]);
  expect(titles("WAIT")).toContain("Wait");
  expect(titles("zapier")).toEqual(["Send a webhook"]);
  // a title that holds the words comes before a sentence that does
  expect(titles("email")[0]).toBe("Send an email");
  expect(titles("email")).toContain("Send a text");
  expect(titles(" ")).toHaveLength(picks.length);
  expect(titles("zzz")).toEqual([]);
});

test("a step whose connection is missing says what to set up and that it can still be added", () => {
  const need = (choice: string) => stepPicks(fresh).find((p) => p.choice === choice)?.need;
  expect(need("action:send_sms")).toBe("Set up texting first. You can still add it to the draft.");
  expect(need("action:send_email")).toBe("Choose an email sender first. You can still add it to the draft.");
  expect(need("action:webhook.send")).toBe("Add a webhook first. You can still add it to the draft.");
  expect(need("action:calendar.create_event")).toBe("Connect Google first. You can still add it to the draft.");
  expect(need("action:create_task")).toBeNull();
  expect(need("wait")).toBeNull();
});

test("the agency's billing step is only for the agency's own client, and a split never for the whole business", () => {
  for (const kind of AGENCY_ONLY) expect(stepPicks(fresh).map((p) => p.choice)).not.toContain(`action:${kind}`);
  expect(stepPicks(ready).map((p) => p.choice)).toContain("action:stripe.invoice_pay_link");
  expect(stepPicks({ ...ready, subject: "client" }).map((p) => p.choice)).not.toContain("split");
  // Task 33: the AI steps are never offered to a funding or credit client, and say what they need without the add-on
  expect(stepPicks({ ...ready, ai: "off" }).map((p) => p.choice).filter((c) => c.startsWith("action:ai_"))).toEqual([]);
  expect(stepPicks(fresh).find((p) => p.choice === "action:ai_draft")?.need).toBe("Needs AI Plus or AI Pro on the plan, or the AI add-on. You can still add it to the draft.");
  expect(stepPicks(ready).find((p) => p.choice === "action:ai_draft")?.need).toBeNull();
});

test("often next: three steps by the one before, only among the steps offered", () => {
  const picks = stepPicks(ready);
  expect(oftenNext("start", picks).map((p) => p.title)).toEqual(["Send a text", "Send an email", "Wait"]);
  expect(oftenNext("action:create_task", picks).map((p) => p.title)).toEqual(["Notify the team", "Add a tag", "Wait"]);
  // EN216: "Wait for approval" (Task 32's step) is offered, and comes first after a draft written by AI
  expect(picks.find((p) => p.choice === "approval")).toMatchObject({ group: "Wait or decide", title: "Wait for approval", need: null });
  expect(oftenNext("action:ai_draft", picks).map((p) => p.title)).toEqual(["Wait for approval", "Send a text", "Send an email"]);
  expect(oftenNext("something.new", picks)).toHaveLength(3);
  expect(oftenNext("start", picks.filter((p) => p.choice !== "action:send_email")).map((p) => p.title)).toEqual(["Send a text", "Wait"]);
});
