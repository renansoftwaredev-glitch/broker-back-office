// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Task SEC-1, in a DOM: a funding or credit-repair contact's form has no date of birth (it belongs in the vault; the database refuses it,
// FN013), and a vault file whose bytes are not the type its row names is not downloaded; one that is, is named by what its bytes are.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/actions/contacts", () => ({ createContact: vi.fn(), updateContact: vi.fn() }));
// the grant desk's malware check (fix wave B) is asked when the dialog opens: a scanned file, as every file here is
vi.mock("@/lib/actions/vault", () => ({ openVaultItem: vi.fn(), documentScanStatus: vi.fn(async () => ({ ok: true, data: { scan: "clean" } })) }));
vi.mock("@/lib/actions/programs", () => ({ openLastFour: vi.fn() }));
vi.mock("@/lib/vault/crypto", () => ({ fromBase64: () => new Uint8Array(), unseal: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { ContactForm } from "@/components/contact-form";
import { VaultOpenDialog } from "@/components/funding/vault-open-dialog";
import { updateContact } from "@/lib/actions/contacts";
import { openVaultItem } from "@/lib/actions/vault";
import { unseal } from "@/lib/vault/crypto";

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const draw = async (node: Parameters<Root["render"]>[0]) => act(async () => root!.render(node));
const values = { first_name: "Dana", last_name: "", email: "", phone: "", source: "", address_street: "", address_city: "", address_state: "", address_zip: "", date_of_birth: "1980-01-02", website: "", tags: [], custom: {} };

test("a funding contact's form has no date of birth and says where it goes; an edit never clears the one already saved", async () => {
  vi.mocked(updateContact).mockResolvedValue({ ok: true, data: { id: 5 } });
  await draw(createElement(ContactForm, { clientId: 3, fields: [], tagOptions: [], dobInVault: true, edit: { contactId: 5, values, onSaved: vi.fn() } }));
  expect(host.querySelector("#date_of_birth")).toBeNull();
  expect(host.textContent).toContain("Date of birth is kept in the vault: save it under Numbers on the contact's page.");
  await act(async () => host.querySelector("form")!.requestSubmit());
  expect(updateContact).toHaveBeenCalledTimes(1);
  expect(vi.mocked(updateContact).mock.calls[0]![0]).not.toHaveProperty("date_of_birth");
});

test("other packs keep the field", async () => {
  await draw(createElement(ContactForm, { clientId: 3, fields: [], tagOptions: [] }));
  expect(host.querySelector("#date_of_birth")).not.toBeNull();
});

const PNG = Uint8Array.from("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", (c) => c.charCodeAt(0));
const PDF = Uint8Array.from("%PDF-1.7\n", (c) => c.charCodeAt(0));

async function openFile(bytes: Uint8Array) {
  vi.mocked(openVaultItem).mockResolvedValue({ ok: true, data: { url: "https://storage.example.test/x", key: "a2V5", file_name: "bank-statement-1.pdf", class: "bank_statement", mime: "application/pdf" } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
  vi.mocked(unseal).mockResolvedValue(bytes);
  const clicked: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
  URL.createObjectURL ??= () => "blob:x";
  URL.revokeObjectURL ??= () => {};
  await draw(createElement(VaultOpenDialog, { item: { kind: "document", id: 12, name: "bank-statement-1.pdf", defaultReason: "review" }, onClose: vi.fn() }));
  await act(async () => host.querySelector("form")!.requestSubmit());
  return clicked;
}

test("a vault file whose bytes are not its row's type is not downloaded", async () => {
  expect(await openFile(PNG)).toEqual([]);
  expect(host.textContent).toContain("This file is not the type it was saved as, so it was not downloaded. Ask an owner to check it.");
});

test("one that is, is downloaded under the name its bytes give", async () => {
  expect(await openFile(PDF)).toEqual(["bank-statement-1.pdf"]);
  expect(host.textContent).toContain("Downloaded bank-statement-1.pdf.");
});
