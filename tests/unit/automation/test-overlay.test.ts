import { expect, test } from "vitest";
import { testOverlay } from "@/lib/automation/flow";
import type { TestStep } from "@/lib/automation/test-run";

// Task 95j: a test run's lines drawn on the flow. Each step's card gets what the test says it would do ("Would send: …"), and a step that
// splits the line says which lane the test took.

const steps: TestStep[] = [
  { nodeId: "n_text", kind: "step_done", text: "Would send this text.", rendered: { body: "Hi Wendy, thanks for reaching out." } },
  { nodeId: "n_wait", kind: "waiting", text: "Would wait for a reply until Wed 9:41 AM." },
  { nodeId: "n_wait", kind: "resumed", reason: "WAIT_TIMEOUT", text: "No reply in the test: goes on after 1 day." },
  { nodeId: "n_mail", kind: "step_done", text: "Would send this email.", rendered: { subject: "Still need help?", body: "Hi Wendy" } },
  { nodeId: "n_if", kind: "branch", detail: { branch: 1 }, text: "Path «VIP» matches" },
  { nodeId: "n_else", kind: "branch", detail: { branch: "else" }, text: "No path matches: goes to Otherwise" },
  { nodeId: "n_split", kind: "branch", detail: { branch: 0, path: "p_ab", split: true }, text: "Would take Path A (50%): this contact always takes this path" },
  { nodeId: "n_cond", kind: "resumed", reason: "CONDITION_WAIT", text: "Conditions met: goes on." },
  { nodeId: "n_fail", kind: "step_failed", detail: { then: "path" }, text: "Would fail: no email address. It would run the steps for when it fails." },
  { nodeId: "n_held", kind: "held", reason: "QUIET_HOURS", rendered: { body: "Hi" }, text: "Held: quiet hours. It would go out at 8:00 AM." },
  { nodeId: "n_text", kind: "step_done", text: "Would send this text.", rendered: { body: "A second visit" } },
  { nodeId: "", kind: "completed", text: "The run would end here." },
];

test("each step says what the test found, a message by its own words, the first visit only", () => {
  const { said } = testOverlay(steps);
  expect(said.n_text).toBe("Would send: Hi Wendy, thanks for reaching out.");
  expect(said.n_wait).toBe("Would wait for a reply until Wed 9:41 AM.");
  expect(said.n_mail).toBe("Would send the email “Still need help?”");
  expect(said.n_held).toBe("Held: quiet hours. It would go out at 8:00 AM.");
  expect(said.n_if).toBe("Path «VIP» matches");
  expect(said[""]).toBeUndefined();
});

test("the lane the test took: a wait that timed out, a path, everyone else, a split's path, conditions met, a step that failed", () => {
  const { lane } = testOverlay(steps);
  expect(lane).toEqual({ n_wait: "on_timeout", n_if: "branch:1", n_else: "else", n_split: "path:0", n_cond: null, n_fail: "on_fail" });
  expect(testOverlay([]).lane).toEqual({});
});

// 95-3 review m10: a step the test found would fail, be held or not go out is drawn in the warning tone
test("the steps that would fail, be held or not go out are marked for the warning tone", () => {
  const { warn } = testOverlay(steps);
  expect(Object.keys(warn).sort()).toEqual(["n_fail", "n_held"]);
});
