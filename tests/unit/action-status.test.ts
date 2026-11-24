// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// The page-level status line (Task 42c; Task 42d Minor 1; Task 44 fix round 1, M-10): an action's words show on the page they were said for and
// take focus once; said for another page (`to`, a Save that lands in the queue), they wait for it, show there, and any later page drops them.
const nav = vi.hoisted(() => ({ path: "/a" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { ActionStatus, ActionStatusLine, useActionStatus } from "@/components/action-status";

let root: Root | null = null;
const grabbed: { say: ((words: string, to?: string) => void) | null } = { say: null };
function Grab() {
  const say = useActionStatus();
  useEffect(() => {
    grabbed.say = say;
  });
  return null;
}
const App = () => createElement(ActionStatus, null, createElement(ActionStatusLine), createElement(Grab));
const line = () => document.getElementById("action-status")!;
function go(path: string) {
  nav.path = path;
  act(() => root!.render(createElement(App)));
}

beforeEach(() => {
  nav.path = "/a";
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(App)));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

test("words said for another page wait for it, show there with focus, and a later page drops them", () => {
  act(() => grabbed.say!("Saved the check.", "/b"));
  expect(line().textContent).toBe(""); // not on the page whose button said them
  go("/b");
  expect(line().textContent).toBe("Saved the check.");
  expect(document.activeElement).toBe(line());
  go("/c");
  expect(line().textContent).toBe("");
  go("/b");
  expect(line().textContent).toBe(""); // never shown again on a return
});

test("words said for this page show at once and another page drops them, as before", () => {
  act(() => grabbed.say!("Added the lead."));
  expect(line().textContent).toBe("Added the lead.");
  expect(document.activeElement).toBe(line());
  go("/b");
  expect(line().textContent).toBe("");
  go("/a");
  expect(line().textContent).toBe("");
});
