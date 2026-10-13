import { expect, test } from "vitest";
import { editList, editNode, numberText, ownerPeople, readList, withValue } from "@/components/step-card";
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
