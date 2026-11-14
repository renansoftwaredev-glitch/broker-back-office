// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { WizardForm } from "@/components/grants/wizard-form";

// Grant intelligence Task 10 fix round 1 (rulings T10-g, T10-h): in a step, a changed answer stays unconfirmed unless ticked, so it asks for
// no note; changing a confirmed answer asks for the note, and changing it back to the saved value takes the note away again.
const actions = vi.hoisted(() => ({ saveWizardStep: vi.fn() }));
vi.mock("@/lib/actions/grant-facts", () => ({ ...actions, confirmFact: vi.fn(), rejectFact: vi.fn(), editFact: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
});
function render(confirmed: boolean, quote: string | null = null) {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const saved = { legal_name: { form: { legal_name: "Test Co" }, confirmed, line: confirmed ? "Confirmed by s1@example.com on Nov 14, 2026: the articles" : "Entered by staff", quote } };
  act(() =>
    root!.render(createElement(WizardForm, { workspaceId: 31, step: "organization", keys: ["legal_name"], saved, next: { href: "/next", words: "Save and continue" }, archived: false })),
  );
  return host;
}
// types into the field as a person would (React reads the input event)
function type(id: string, text: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const note = () => document.getElementById("legal_name.note");

test("changing a confirmed answer asks for the note; changing it back takes it away", () => {
  const host = render(true);
  expect(document.getElementById("legal_name.confirmed")).toBeNull(); // nothing to tick: it is confirmed
  type("legal_name", "Other Co");
  expect(note()).not.toBeNull();
  expect(host.textContent).toContain("This answer was confirmed, so the new one is saved as confirmed by you.");
  type("legal_name", "Test Co");
  expect(note()).toBeNull();
});

test("changing an unconfirmed answer asks for no note unless Confirmed is ticked, and sends the tick as it is", async () => {
  render(false);
  type("legal_name", "Other Co");
  expect(note()).toBeNull();
  actions.saveWizardStep.mockResolvedValueOnce({ ok: true, data: { saved: 1 } });
  await act(async () => (document.querySelector("button[type=submit]") as HTMLButtonElement).click());
  expect(actions.saveWizardStep).toHaveBeenLastCalledWith({
    workspace_id: 31,
    step: "organization",
    answers: { legal_name: { value: "Other Co", confirmed: false, note: "" } },
  });
  act(() => (document.getElementById("legal_name.confirmed") as HTMLInputElement).click());
  expect(note()).not.toBeNull();
});

// Task 11 (ruling T11-g): a fact read from a document shows the passage it was read from before anyone ticks Confirmed, as text
test("a document fact's quote shows above Confirmed, as text", () => {
  const host = render(false, "Test Co <b>LLC</b> is a family bakery");
  const quote = host.querySelector("blockquote");
  expect(quote?.textContent).toBe("Test Co <b>LLC</b> is a family bakery");
  expect(quote?.querySelector("b")).toBeNull();
  const box = document.getElementById("legal_name.confirmed")!;
  expect(quote!.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  expect(render(false).querySelector("blockquote")).toBeNull();
});
