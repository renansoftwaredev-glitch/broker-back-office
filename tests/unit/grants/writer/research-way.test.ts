// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";

// Grant writer Phase 4 delta review M4: when Start writing or Take the new research comes back with Phase 3's blocked step (GR100), the
// step's label and link show under the error, as the writing guide's step 12 shows them (Polish 1): the step's own action, else Open the
// application. A refusal with no step (the take's own check) shows the error alone. The real components in a DOM; the actions are stand-ins.
const actions = vi.hoisted(() => ({ startWriting: vi.fn(), buildPlan: vi.fn(), takeNewResearch: vi.fn() }));
vi.mock("@/lib/actions/grant-writing", () => ({ ...actions, requestMissingInformation: vi.fn(), requestSectionWrite: vi.fn(), restoreVersion: vi.fn(), saveSection: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { TakeResearch } from "@/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/sections/[sectionId]/editor";
import { StartWriting } from "@/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/start-writing";
import { CODE_MESSAGES } from "@/lib/actions/common";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
});
function render(element: ReturnType<typeof createElement>) {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}
const press = async (host: Element, name: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!.click());
const links = (host: Element) => [...host.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
const STEP = { key: "strategy", title: "Approve the strategy", why: "w", state: "current", who: "you", blockedBy: null };
const blocked = (action: { label: string; href: string } | null) => ({ ok: false, error: CODE_MESSAGES.GR100, code: "GR100", step: { ...STEP, action } });
const APPLICATION = "/clients/7/grants/applications/5";

test.each([
  ["Take the new research", () => createElement(TakeResearch, { clientId: 7, applicationId: 5 }), actions.takeNewResearch],
  ["Start writing", () => createElement(StartWriting, { clientId: 7, applicationId: 5, plan: `${APPLICATION}/writing/plan` }), actions.startWriting],
] as const)("%s: Phase 3's blocked step shows its label and link under the error; with no action, Open the application", async (button, element, action) => {
  const host = render(element());
  action.mockResolvedValueOnce(blocked({ label: "Approve the strategy brief", href: `${APPLICATION}/strategy` }));
  await press(host, button);
  expect(host.textContent).toContain(CODE_MESSAGES.GR100);
  expect(links(host)).toEqual([["Approve the strategy brief", `${APPLICATION}/strategy`]]);

  action.mockResolvedValueOnce(blocked(null));
  await press(host, button);
  expect(links(host)).toEqual([["Open the application", APPLICATION]]);

  // the take's own check refused it (the rows changed since the read): GR100's words, no step
  action.mockResolvedValueOnce({ ok: false, error: CODE_MESSAGES.GR100, code: "GR100" });
  await press(host, button);
  expect(host.textContent).toContain(CODE_MESSAGES.GR100);
  expect(links(host)).toEqual([]);
});
