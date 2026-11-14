// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";

// Grant intelligence Task 11 (T11-c; fix round 1): the vault's open dialog says what a grant document's malware check found before it
// opens. A file that failed it is not opened: "Cannot be opened" in danger colours, and Open stays disabled. A file no scanner checked is
// warned about in warning colours, and Open works. A document no grant workspace links shows nothing new.
const actions = vi.hoisted(() => ({ documentScanStatus: vi.fn(), openVaultItem: vi.fn() }));
vi.mock("@/lib/actions/vault", () => actions);
vi.mock("@/lib/actions/programs", () => ({ openLastFour: vi.fn() }));
vi.mock("@/lib/supabase/lazy-browser", () => ({ loadBrowserSupabase: vi.fn(), OFFLINE_MESSAGE: "offline" }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { VaultOpenDialog } from "@/components/funding/vault-open-dialog";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
});
async function render(scan: string | null) {
  actions.documentScanStatus.mockResolvedValue({ ok: true, data: { scan } });
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(createElement(VaultOpenDialog, { item: { kind: "document", id: 41, name: "grant-evidence-1.pdf" }, onClose: () => {} })));
  const open = [...host.querySelectorAll("button")].find((b) => b.textContent === "Open")!;
  return { host, open, warning: host.querySelector("#vault-open-warning") };
}

test.each(["infected", "scan_failed"])("a %s file: Cannot be opened, in danger colours, and Open stays disabled", async (scan) => {
  const { open, warning } = await render(scan);
  expect(actions.documentScanStatus).toHaveBeenCalledWith({ id: 41 });
  expect(warning?.textContent).toContain("Cannot be opened");
  expect(warning?.className).toContain("bg-destructive-soft");
  expect(warning?.className).not.toContain("warning");
  expect(open.disabled).toBe(true);
});

test("an unscanned file: the not-scanned warning in warning colours, and Open works", async () => {
  const { open, warning } = await render("unscanned");
  expect(warning?.textContent).toContain("Not scanned for malware");
  expect(warning?.className).toContain("bg-warning-soft");
  expect(open.disabled).toBe(false);
});

test("a loan document no grant workspace links: no warning", async () => {
  const { open, warning } = await render(null);
  expect(warning).toBeNull();
  expect(open.disabled).toBe(false);
});
