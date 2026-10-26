import { expect, test } from "vitest";
import { editList, editNode, numberText, ownerPeople, readList, waitTimeout, withBusinessDays, withValue, withWaitTimeout } from "@/components/step-card";
import { publishErrors } from "@/lib/automation/publish-check";
import { parseDefinition } from "@/lib/automation/definition";
import type { WorkflowNode } from "@/lib/automation/definition";

// Task 68 fix round 1: every person on an owner step's card has a name of their own, for a screen reader too
test("an owner step lists the team, then each ticked person no longer on it by a numbered name", () => {
  const team = [{ id: "u1", email: "owner@example.com" }, { id: "u2", email: "" }];
  const picked = [{ user_id: "u1", weight: 1 }, { user_id: "gone-a", weight: 2 }, { user_id: "gone-b", weight: 1 }];
  expect(ownerPeople(team, picked)).toEqual([
    { id: "u1", name: "owner@example.com" },
    { id: "u2", name: "A team member 1" },
    { id: "gone-a", name: "A former team member 2" },
    { id: "gone-b", name: "A former team member 3" },
  ]);
  expect(ownerPeople(team, []).map((p) => p.id)).toEqual(["u1", "u2"]);
});

test("a number field keeps what was typed while it means the value, and shows a value that changed elsewhere", () => {
  expect(numberText("30", 30)).toBe("30");
  expect(numberText("030", 30)).toBe("030"); // typed this way, same number
  expect(numberText("", undefined)).toBe("");
  // the row above was removed: this field now belongs to the condition that held 7 days
  expect(numberText("30", 7)).toBe("7");
  expect(numberText("30", undefined)).toBe("");
  expect(numberText("", 5)).toBe("5");
});

test("steps are found and changed in any list of the tree", () => {
  const task = (id: string): WorkflowNode => ({ id, type: "action", kind: "create_task", params: { title: id } });
  const nodes: WorkflowNode[] = [
    { id: "n_branch01", type: "if_else", branches: [{ label: "A", when: { any: [{ all: [] }] }, nodes: [task("n_inner001")] }], else: [task("n_else0001")] },
    { id: "n_wait0001", type: "wait", wait: { kind: "event", event: "message.replied", on_timeout: [task("n_late0001")] }, max_days: 3 },
  ];
  expect(readList(nodes, { parent: "n_branch01", slot: "branch:0" }).map((n) => n.id)).toEqual(["n_inner001"]);
  expect(readList(nodes, { parent: "n_wait0001", slot: "on_timeout" }).map((n) => n.id)).toEqual(["n_late0001"]);
  const added = editList(nodes, { parent: "n_branch01", slot: "else" }, (list) => [...list, task("n_else0002")]);
  expect(readList(added, { parent: "n_branch01", slot: "else" }).map((n) => n.id)).toEqual(["n_else0001", "n_else0002"]);
  const renamed = editNode(nodes, "n_late0001", (n) => (n.type === "action" ? { ...n, params: { title: "Call" } } : n));
  expect(readList(renamed, { parent: "n_wait0001", slot: "on_timeout" })[0]).toMatchObject({ params: { title: "Call" } });
  expect(nodes[1]).toMatchObject({ wait: { on_timeout: [{ params: { title: "n_late0001" } }] } }); // never changed in place
});

// Task 75: a split's paths are lists of their own ("path:<i>"), found and changed like a branch's, in the tree and inside each other
test("a split's paths are lists the builder reads and changes, one path at a time, wherever the split sits", () => {
  const task = (id: string): WorkflowNode => ({ id, type: "action", kind: "create_task", params: { title: id } });
  const inner: WorkflowNode = { id: "n_inner001", type: "split", paths: [{ id: "p_xpath001", label: "X", percent: 50, nodes: [task("n_xone0001")] }, { id: "p_ypath001", label: "Y", percent: 50, nodes: [] }] };
  const nodes: WorkflowNode[] = [
    { id: "n_split001", type: "split", paths: [{ id: "p_apath001", label: "A", percent: 40, nodes: [task("n_aone0001")] }, { id: "p_bpath001", label: "B", percent: 60, nodes: [inner] }] },
  ];
  expect(readList(nodes, { parent: "n_split001", slot: "path:0" }).map((n) => n.id)).toEqual(["n_aone0001"]);
  expect(readList(nodes, { parent: "n_split001", slot: "path:1" }).map((n) => n.id)).toEqual(["n_inner001"]);
  expect(readList(nodes, { parent: "n_inner001", slot: "path:0" }).map((n) => n.id)).toEqual(["n_xone0001"]);
  expect(readList(nodes, { parent: "n_split001", slot: "path:5" })).toEqual([]);
  // adding a step to the inner split's second path touches nothing else
  const added = editList(nodes, { parent: "n_inner001", slot: "path:1" }, (list) => [...list, task("n_yone0001")]);
  expect(readList(added, { parent: "n_inner001", slot: "path:1" }).map((n) => n.id)).toEqual(["n_yone0001"]);
  expect(readList(added, { parent: "n_inner001", slot: "path:0" }).map((n) => n.id)).toEqual(["n_xone0001"]);
  expect(readList(added, { parent: "n_split001", slot: "path:0" }).map((n) => n.id)).toEqual(["n_aone0001"]);
  // a step deep in a path is found and renamed; the percents of the split are kept
  const renamed = editNode(nodes, "n_xone0001", (n) => (n.type === "action" ? { ...n, params: { title: "Call" } } : n));
  expect(readList(renamed, { parent: "n_inner001", slot: "path:0" })[0]).toMatchObject({ params: { title: "Call" } });
  expect(renamed[0]).toMatchObject({ paths: [{ percent: 40 }, { percent: 60 }] });
  expect(nodes[0]).toMatchObject({ paths: [{ nodes: [{ id: "n_aone0001" }] }, { nodes: [{ id: "n_inner001" }] }] }); // never changed in place
});

// Task 30: a text's email fallback is two boxes of one object param; emptying both leaves no fallback at all
test("a dotted field sets a value inside its object param, and an emptied object goes", () => {
  const one = withValue({ body: "Hi" }, "email_fallback.subject", "Your visit");
  expect(one).toEqual({ body: "Hi", email_fallback: { subject: "Your visit" } });
  const both = withValue(one, "email_fallback.body", "See you");
  expect(both).toEqual({ body: "Hi", email_fallback: { subject: "Your visit", body: "See you" } });
  expect(withValue(withValue(both, "email_fallback.subject", ""), "email_fallback.body", "")).toEqual({ body: "Hi" });
  expect(withValue({ body: "Hi" }, "body", "")).toEqual({});
});

// Task 95-1 (build-plan carry): the wait's "Stop waiting after" edits the timeout that applies (timeout_minutes, else max_days, EN18)
test("a wait's stop-waiting time is the timeout in effect, and editing it saves timeout_minutes", () => {
  const speed: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "event", event: "message.replied", timeout_minutes: 15, on_timeout: [] }, max_days: 90 };
  const old: WorkflowNode = { id: "n_wait0002", type: "wait", wait: { kind: "event", event: "message.replied", on_timeout: [] }, max_days: 3 };
  const conditions: WorkflowNode = { id: "n_wait0003", type: "wait", wait: { kind: "conditions", when: { any: [{ all: [] }] }, recheck_minutes: 60, on_timeout: [] }, max_days: 7 };
  expect(waitTimeout(speed)).toBe(15); // the template's 15 minutes, not the 90 days of max_days
  expect(waitTimeout(old)).toBe(3 * 1_440);
  expect(waitTimeout(conditions)).toBe(7 * 1_440);
  // two hours: saved where the engine reads it; the hard limit is untouched
  expect(withWaitTimeout(speed, 120)).toMatchObject({ wait: { timeout_minutes: 120 }, max_days: 90 });
  expect(withWaitTimeout(old, 60)).toMatchObject({ wait: { timeout_minutes: 60 }, max_days: 3 });
  expect(waitTimeout(withWaitTimeout(old, 60))).toBe(60);
  // longer than the hard limit: the limit grows with it, so the draft stays valid
  const long = withWaitTimeout(conditions, 10 * 1_440 + 1);
  expect(long).toMatchObject({ wait: { timeout_minutes: 10 * 1_440 + 1 }, max_days: 11 });
  expect(parseDefinition({ schema: 1, triggers: [{ id: "t_trig0001", kind: "manual", params: {} }], goals: [], nodes: [long] }, "draft")).toMatchObject({ ok: true });
  // never past the 365-day cap: the minutes are capped too, so the wait stays valid (95-1 review M8)
  const capped = withWaitTimeout(speed, 999_999);
  expect(capped).toMatchObject({ wait: { timeout_minutes: 365 * 1_440 }, max_days: 365 });
  expect(parseDefinition({ schema: 1, triggers: [{ id: "t_trig0001", kind: "manual", params: {} }], goals: [], nodes: [capped] }, "draft")).toMatchObject({ ok: true });
});

// Task R6b-2 (EN428 C10): a business-days wait set in the builder stays publishable: its hard limit (max_days) grows past the most calendar
// days the business days can take (the publish check's WAIT_TOO_LONG), and never shrinks
test("a business-days wait's limit grows to cover its weekends", () => {
  const wait: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };
  const def = (node: WorkflowNode) => ({ schema: 1 as const, triggers: [{ id: "t_trig0001", kind: "manual", params: {} }], settings: { subject: "contact" as const, reentry: "never" as const, stop_on_reply: false, pause_on_closed_days: false }, goals: [], nodes: [node] });
  expect(withBusinessDays(wait, 3)).toEqual({ ...wait, wait: { kind: "business_days", days: 3 }, max_days: 90 });
  expect(withBusinessDays({ ...wait, max_days: 5 }, 3)).toMatchObject({ max_days: 6 }); // 3 business days can take 5 calendar days
  for (const days of [3, 70, 250]) {
    const node = withBusinessDays(wait, days);
    expect(node.type === "wait" && node.max_days).toBeLessThanOrEqual(365);
    expect(publishErrors(def(node) as never).filter((e) => e.code === "WAIT_TOO_LONG"), `${days} business days`).toEqual([]);
  }
});
