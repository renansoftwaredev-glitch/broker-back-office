// @vitest-environment happy-dom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { AddCustomerForm } from "@/components/grants/add-customer-form";
import { ArchiveControl, RefocusAfterChange, RestoreButton } from "@/components/grants/workspace-settings";

// Grant intelligence Task 9 fix round 1 (ruling T9-g): where the focus goes when Archive and Restore swap the part of the page their button
// sat in (M1, WCAG 2.4.3), Add customer while the picked company's contacts load (M5), and the client's own required fields asked for a new
// company and contact. Each real component in a DOM; the actions and the router are stand-ins.
const actions = vi.hoisted(() => ({ archiveWorkspace: vi.fn(), unarchiveWorkspace: vi.fn(), createGrantWorkspace: vi.fn() }));
vi.mock("@/lib/actions/grant-workspaces", () => ({ ...actions, setWorkspaceStaff: vi.fn(), setPrimaryContact: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
const button = (host: Element, words: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === words)!;
const press = async (target: HTMLElement) => act(async () => target.click());

test("M1: the question takes the focus, Keep it gives it back to Archive workspace", async () => {
  const host = render(createElement(ArchiveControl, { workspaceId: 31, company: "Test Co (synthetic)" }));
  await press(button(host, "Archive workspace"));
  expect(document.activeElement?.id).toBe("archive-question");
  await press(button(host, "Keep it"));
  expect(document.activeElement).toBe(button(host, "Archive workspace"));
});

test("M1: after Archive the archived notice's Restore takes the focus; a refused archive keeps it on the question", async () => {
  actions.archiveWorkspace.mockResolvedValueOnce({ ok: false, error: "Only owners and admins can do this for grants." });
  const host = render(createElement(ArchiveControl, { workspaceId: 31, company: "Test Co (synthetic)" }));
  await press(button(host, "Archive workspace"));
  await press(button(host, "Archive"));
  expect(document.activeElement?.id).toBe("archive-question");
  expect(host.textContent).toContain("Only owners and admins can do this for grants.");

  actions.archiveWorkspace.mockResolvedValueOnce({ ok: true, data: { workspace_id: 31 } });
  await press(button(host, "Archive"));
  expect(actions.archiveWorkspace).toHaveBeenLastCalledWith({ workspace_id: 31 });
  // the refreshed page: the settings are gone, the archived notice and its Restore came (the overview remounts RefocusAfterChange)
  act(() => root!.render(createElement(Fragment, null, createElement(RefocusAfterChange, { key: "archived" }), createElement(RestoreButton, { workspaceId: 31 }))));
  expect(document.activeElement?.id).toBe("restore-workspace");
});

test("M1: after Restore the Next step's link takes the focus; a refused restore keeps it on Restore", async () => {
  actions.unarchiveWorkspace.mockResolvedValueOnce({ ok: false, error: "This grant workspace was not found. Open Grant customers again." });
  const host = render(createElement(Fragment, null, createElement(RefocusAfterChange, { key: "archived" }), createElement(RestoreButton, { workspaceId: 31 })));
  await press(button(host, "Restore workspace"));
  expect(document.activeElement?.id).toBe("restore-workspace");

  actions.unarchiveWorkspace.mockResolvedValueOnce({ ok: true, data: { workspace_id: 31 } });
  await press(button(host, "Restore workspace"));
  act(() =>
    root!.render(createElement(Fragment, null, createElement(RefocusAfterChange, { key: "active" }), createElement("a", { id: "next-step-action", href: "/x" }, "Start onboarding"))),
  );
  expect(document.activeElement?.id).toBe("next-step-action");
});

const formProps = {
  clientId: 7,
  companies: [{ id: 4, name: "Other Co (synthetic)" }, { id: 5, name: "Third Co (synthetic)" }],
  chosen: { id: 4, name: "Other Co (synthetic)", contacts: [{ id: 12, name: "Ben Synthetic" }] },
  staff: [],
  fields: { company: [], contact: [] },
};

test("M5: while another company's contacts load, the form says so and cannot be sent", async () => {
  const host = render(createElement(AddCustomerForm, formProps));
  const select = host.querySelector<HTMLSelectElement>("[id='company.id']")!;
  expect(button(host, "Add customer").disabled).toBe(false);
  act(() => {
    select.value = "5";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.querySelector("[role=status]")?.textContent).toBe("Loading contacts…");
  expect(button(host, "Add customer").disabled).toBe(true);
  expect(host.querySelector("[id='primary_contact_id']")).toBeNull(); // the old company's contacts are not offered for the new one
  act(() => root!.render(createElement(AddCustomerForm, { ...formProps, chosen: { id: 5, name: "Third Co (synthetic)", contacts: [] } })));
  expect(host.textContent).not.toContain("Loading contacts…");
  expect(button(host, "Add customer").disabled).toBe(false);
});

test("a new company asks the client's own required company and contact fields, and sends them", async () => {
  actions.createGrantWorkspace.mockResolvedValue({ ok: false, error: "Check the highlighted fields.", fieldErrors: { "company.contact.custom.region": "Required" } });
  const region = { key: "region", label: "Region", type: "text", options: [], required: true };
  const host = render(createElement(AddCustomerForm, { ...formProps, chosen: null, fields: { company: [region], contact: [region] } }));
  const field = (id: string) => host.querySelector<HTMLInputElement>(`[id='${id}']`)!;
  expect(host.querySelector("label[for='company.custom.region']")?.textContent).toBe("Region (required)");
  expect(host.querySelector("label[for='company.contact.custom.region']")?.textContent).toBe("Region (required)");
  act(() => {
    field("company.name").value = "Test Co (synthetic)";
    field("company.custom.region").value = "West";
  });
  await act(async () => host.querySelector("form")!.requestSubmit());
  expect(actions.createGrantWorkspace.mock.calls[0]![0]).toMatchObject({ company: { name: "Test Co (synthetic)", custom: { region: "West" }, contact: { custom: { region: "" } } } });
  // the refusal shows on its own field, not as loose words in the form's error
  expect(field("company.contact.custom.region").getAttribute("aria-invalid")).toBe("true");
  expect(host.querySelector("#form-error")?.textContent).toBe("Check the highlighted fields.");
});
