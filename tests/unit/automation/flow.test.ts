import { expect, test } from "vitest";
import { findPlace } from "@/components/step-card";
import type { WorkflowNode } from "@/lib/automation/definition";
import { insertValue, laneLabels, previewText, sameDefinition, valueParts, waitWords } from "@/lib/automation/flow";

// Task 95f/95h: the words and helpers the builder's flow draws with. The stored text never changes shape: values stay {{key}}.

test("valueParts splits a text into words and values, each value by its short label", () => {
  expect(valueParts("Hi {{contact.first_name}}, this is {{ business.name }}.")).toEqual([
    { text: "Hi " },
    { key: "contact.first_name", label: "First name" },
    { text: ", this is " },
    { key: "business.name", label: "Business name" },
    { text: "." },
  ]);
  // a value from the trigger or a written draft reads by its family; an unknown one by its key; a half value (a clipped sentence) stays text
  expect(valueParts("{{event.amount}} {{draft.reply}} {{nope.key}}")).toEqual([
    { key: "event.amount", label: "From the trigger: amount" },
    { text: " " },
    { key: "draft.reply", label: "Written draft: reply" },
    { text: " " },
    { key: "nope.key", label: "nope.key" },
  ]);
  expect(valueParts('Send the text "Hi {{contact.fi…"')).toEqual([{ text: 'Send the text "Hi {{contact.fi…"' }]);
  expect(valueParts("")).toEqual([]);
});

test("insertValue puts {{key}} where the caret is, replacing a selection, and says where the caret goes", () => {
  expect(insertValue("Hi , thanks", 3, 3, "contact.first_name")).toEqual({ text: "Hi {{contact.first_name}}, thanks", caret: 25 });
  expect(insertValue("Hi NAME", 3, 7, "contact.first_name")).toEqual({ text: "Hi {{contact.first_name}}", caret: 25 });
  // a caret past the end (the field changed since) appends
  expect(insertValue("Hi", 40, 40, "business.name")).toEqual({ text: "Hi{{business.name}}", caret: 19 });
});

test("previewText fills the sample values and keeps the others by their label in brackets", () => {
  expect(previewText("Hi {{contact.first_name}}, {{business.name}} here. {{invoice.pay_link}}", { "contact.first_name": "Jordan", "business.name": "Northside" })).toBe(
    "Hi Jordan, Northside here. [Invoice payment link]",
  );
});

const event = (timeout: number | undefined, on_timeout: WorkflowNode[] = []): Extract<WorkflowNode, { type: "wait" }> => ({
  id: "n_wait0001",
  type: "wait",
  wait: { kind: "event", event: "message.replied", ...(timeout === undefined ? {} : { timeout_minutes: timeout }), on_timeout },
  max_days: 1,
});

test("waitWords says a wait as the pill on the line reads it", () => {
  expect(waitWords({ id: "n_w", type: "wait", wait: { kind: "duration", minutes: 1_440 }, max_days: 90 }, "contact")).toBe("Wait 1 day");
  expect(waitWords(event(undefined), "contact")).toBe("Wait up to 1 day for a reply");
  expect(waitWords(event(15), "contact")).toBe("Wait up to 15 minutes for a reply");
  expect(waitWords({ id: "n_w", type: "wait", wait: { kind: "recurring", weekdays: [2, 4], at: "09:00" }, max_days: 90 }, "contact")).toMatch(/^Wait until /);
  expect(waitWords({ id: "n_w", type: "wait", wait: { kind: "record", field: "appointment.starts_at", offset_minutes: -60 }, max_days: 90 }, "contact")).toBe(
    "Wait until 1 hour before the appointment starts",
  );
});

test("laneLabels names each lane a step draws: what happened or not for a wait, each path, everyone else", () => {
  expect(laneLabels(event(1_440))).toEqual([
    { slot: null, label: "They replied", tone: "yes" },
    { slot: "on_timeout", label: "No reply after 1 day", tone: "no" },
  ]);
  const ifElse: WorkflowNode = { id: "n_if000001", type: "if_else", branches: [{ label: "VIP", when: { any: [{ all: [] }] }, nodes: [] }, { label: " ", when: { any: [{ all: [] }] }, nodes: [] }], else: [] };
  expect(laneLabels(ifElse).map((lane) => [lane.slot, lane.label])).toEqual([
    ["branch:0", "VIP"],
    ["branch:1", "Path 2"],
    ["else", "Everyone else"],
  ]);
  const split: WorkflowNode = { id: "n_split001", type: "split", paths: [{ id: "p_a", label: "Path A", percent: 50, nodes: [] }, { id: "p_b", label: "Path B", percent: 50, nodes: [] }] };
  expect(laneLabels(split).map((lane) => lane.label)).toEqual(["Path A · 50%", "Path B · 50%"]);
  expect(laneLabels({ id: "n_act00001", type: "action", kind: "create_task", params: {}, on_fail: { mode: "path", nodes: [] } })).toEqual([{ slot: "on_fail", label: "If it fails", tone: "no" }]);
  expect(laneLabels({ id: "n_act00001", type: "action", kind: "create_task", params: {} })).toEqual([]);
});

test("sameDefinition ignores the order of keys", () => {
  expect(sameDefinition({ a: 1, b: { c: [1, { d: 2, e: 3 }] } }, { b: { c: [1, { e: 3, d: 2 }] }, a: 1 })).toBe(true);
  expect(sameDefinition({ a: 1 }, { a: 2 })).toBe(false);
  expect(sameDefinition({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
});

test("findPlace finds the list and the index a step sits at, at any depth", () => {
  const inner: WorkflowNode = { id: "n_inner001", type: "exit" };
  const nodes: WorkflowNode[] = [{ id: "n_first001", type: "exit" }, event(60, [{ id: "n_mail0001", type: "exit" }, inner])];
  expect(findPlace(nodes, "n_first001")).toEqual({ list: { parent: null, slot: "nodes" }, index: 0 });
  expect(findPlace(nodes, "n_inner001")).toEqual({ list: { parent: "n_wait0001", slot: "on_timeout" }, index: 1 });
  expect(findPlace(nodes, "n_gone0001")).toBeNull();
});
