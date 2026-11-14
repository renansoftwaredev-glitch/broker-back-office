// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { FactReviewRow } from "@/components/grants/fact-review-row";
import type { FactView } from "@/lib/grants/evidence";

// Grant intelligence Task 10 (rulings T10-b, T10-f): an evidence row shows quotes and notes as text, never markup, and after a confirm,
// reject or edit the keyboard focus goes to the fact in its new place (never the page body); a refusal keeps it in the row's form. The
// real component in a DOM; the actions are stand-ins, and the refreshed page is rendered by hand.
const actions = vi.hoisted(() => ({ confirmFact: vi.fn(), rejectFact: vi.fn(), editFact: vi.fn() }));
vi.mock("@/lib/actions/grant-facts", () => ({ ...actions, saveWizardStep: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
});
const view = (over: Partial<FactView> = {}): FactView => ({
  id: 3, supersedesId: null, key: "employees", title: "Employees", step: "Financial and operational", value: "12 (payroll)",
  claim: "The company had 12 employees.", state: "unconfirmed", source: "Read from grant-evidence-1.pdf, page 3",
  quote: "We employ <b>12</b> people.<script>alert(1)</script>", confidence: "Extraction confidence 82%", checks: [],
  form: { "employees.count": "12", "employees.basis": "payroll" }, actions: ["confirm", "edit", "reject"], documentId: 70, origin: "document", ...over,
});
// the page's parts, each its own list (a fact that changes state moves to another, so its row mounts again)
function page(parts: Record<string, FactView[]>, history: FactView[] = []) {
  const list = (facts: FactView[]) => createElement("ul", null, ...facts.map((fact) => createElement(FactReviewRow, { key: fact.id, fact })));
  return createElement("div", null, ...Object.entries(parts).map(([id, facts]) => createElement("section", { key: id, id }, list(facts))),
    createElement("details", { key: "history" }, createElement("summary", null, "History"), list(history)));
}
function render(element: ReturnType<typeof createElement>) {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}
const button = (host: Element, name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name)!;
const press = async (target: HTMLElement) => act(async () => target.click());
const type = (input: HTMLInputElement, text: string) => {
  input.value = text;
};

test("the quote and the note are text, never markup", () => {
  const host = render(page({ confirmed: [view({ state: "confirmed", checks: ["Confirmed by s1@example.com on Nov 14, 2026: <i>payroll</i>"], actions: [] })] }));
  expect(host.querySelector("blockquote")?.textContent).toBe("We employ <b>12</b> people.<script>alert(1)</script>");
  expect(host.querySelectorAll("blockquote b, blockquote script, i")).toHaveLength(0);
  expect(host.textContent).toContain("Confirmed by s1@example.com on Nov 14, 2026: <i>payroll</i>");
});

test("Confirm opens the note, which takes the focus; Cancel gives it back; after the confirm the fact in Confirmed has it", async () => {
  const host = render(page({ "to-confirm": [view()], confirmed: [] }));
  await press(button(host, "Confirm: Employees"));
  const note = document.getElementById("fact-3-note") as HTMLInputElement;
  expect(document.activeElement).toBe(note);
  await press(button(host, "Cancel"));
  expect(document.activeElement).toBe(button(host, "Confirm: Employees"));

  await press(button(host, "Confirm: Employees"));
  actions.confirmFact.mockResolvedValueOnce({ ok: false, error: "Check the highlighted fields.", fieldErrors: { note: "Say how you checked it, such as against the 2025 tax return" } });
  await press(button(host, "Confirm fact: Employees"));
  expect(document.activeElement?.id).toBe("fact-3-note"); // a refusal keeps it in the form, at the field it names

  type(document.getElementById("fact-3-note") as HTMLInputElement, "the 2025 payroll");
  actions.confirmFact.mockResolvedValueOnce({ ok: true, data: { fact_id: 3 } });
  await press(button(host, "Confirm fact: Employees"));
  expect(actions.confirmFact).toHaveBeenLastCalledWith({ fact_id: 3, note: "the 2025 payroll" });
  act(() => root!.render(page({ "to-confirm": [], confirmed: [view({ state: "confirmed", actions: ["edit", "reject"] })] })));
  expect(document.activeElement?.id).toBe("fact-3");
  expect(document.activeElement?.closest("section")?.id).toBe("confirmed");
});

test("after a reject the fact in the history has the focus, its disclosure opened", async () => {
  const host = render(page({ "to-confirm": [view()] }));
  await press(button(host, "Reject: Employees"));
  actions.rejectFact.mockResolvedValueOnce({ ok: true, data: { fact_id: 3 } });
  await press(button(host, "Reject fact: Employees"));
  expect(actions.rejectFact).toHaveBeenLastCalledWith({ fact_id: 3, note: "" });
  act(() => root!.render(page({ "to-confirm": [] }, [view({ state: "rejected", actions: [] })])));
  expect(document.activeElement?.id).toBe("fact-3");
  expect(host.querySelector("details")?.open).toBe(true);
});

test("after an edit the new version has the focus; the edit sends the typed value and its claim", async () => {
  const host = render(page({ "to-confirm": [view()], confirmed: [] }));
  await press(button(host, "Edit: Employees"));
  expect(document.activeElement?.id).toBe("fact-3-employees.count");
  type(document.getElementById("fact-3-employees.count") as HTMLInputElement, "14");
  type(document.getElementById("fact-3-note") as HTMLInputElement, "the 2025 payroll");
  actions.editFact.mockResolvedValueOnce({ ok: true, data: { fact_id: 9 } });
  await press(button(host, "Save edit: Employees"));
  // the value only: the server makes the claim from it (T10-h)
  expect(actions.editFact).toHaveBeenLastCalledWith({ fact_id: 3, value: { count: 14, basis: "payroll" }, note: "the 2025 payroll" });
  act(() => root!.render(page({ "to-confirm": [], confirmed: [view({ id: 9, supersedesId: 3, value: "14 (payroll)", state: "confirmed" })] }, [view({ state: "superseded", actions: [] })])));
  expect(document.activeElement?.id).toBe("fact-9");
});
