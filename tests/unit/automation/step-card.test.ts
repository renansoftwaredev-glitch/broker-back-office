import { expect, test } from "vitest";
import { editList, editNode, numberText, readList } from "@/components/step-card";
import type { WorkflowNode } from "@/lib/automation/definition";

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
    { id: "n_branch01", type: "if_else", branches: [{ label: "A", when: { all: [] }, nodes: [task("n_inner001")] }], else: [task("n_else0001")] },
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
