// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Task F2-H (ruling EN932): the walk-through's dead ends, in a DOM, pressed as a person presses them: Send the application and its Copy link
// (Must fix 1), Ask Dana to allow these lenders (Must fix 2), Add an owner (Should fix 2), the demo words of Send the application to sign
// (Should fix 3).
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/links", () => ({ askApplication: vi.fn(), askLenderConsent: vi.fn(), askFeeAgreement: vi.fn(), createDocumentLink: vi.fn() }));
vi.mock("@/lib/actions/offers", () => ({ askClientForStips: vi.fn() }));
vi.mock("@/lib/actions/client-messages", () => ({ approveClientMessage: vi.fn(), cancelClientMessages: vi.fn() }));
vi.mock("@/lib/actions/contacts", () => ({ createContact: vi.fn() }));
vi.mock("@/lib/actions/applications", () => ({ sendApplicationToSign: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { ConsentAsk } from "@/components/funding/consent-ask";
import { MissingBand } from "@/components/funding/deal/missing-band";
import { AddOwner } from "@/components/funding/deal/add-owner";
import { ApplicantLinkCopy, ApplicationSend } from "@/components/funding/deal/applicant-link-copy";
import { SendApplication } from "@/components/funding/deal/header-panels";
import { approveClientMessage } from "@/lib/actions/client-messages";
import { createContact } from "@/lib/actions/contacts";
import { askApplication, askLenderConsent } from "@/lib/actions/links";
import { claimProblems } from "@/lib/funding/claims";

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.clearAllMocks();
  // happy-dom's dialog: showModal opens it, close closes it
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
const draw = async (node: Parameters<Root["render"]>[0]) => act(async () => root!.render(node));
const buttons = (name: string) => [...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === name);
const press = async (name: string, nth = 0) => act(async () => buttons(name)[nth]!.click());
async function type(name: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const LINK = `/d/${"t".repeat(43)}`;

// ---------------------------------------------------------------- Must fix 1

test("Send the application: the Send dialog shows application_ready as it goes; Send asks on the applicant's link, then approves it", async () => {
  vi.mocked(askApplication).mockResolvedValue({ ok: true, data: { link: null } });
  vi.mocked(approveClientMessage).mockResolvedValue({ ok: true, data: { id: 9 } });
  await draw(createElement(ApplicationSend, { opportunityId: 21, first: "Dana", to: "Dana Wells · dana@example.test", business: "Trifecta Funding", footer: "Trifecta Funding · 1 Main St" }));
  await press("Send the application");
  const dialog = host.querySelector("dialog")!;
  expect(dialog.textContent).toContain("Dana Wells · dana@example.test");
  expect(dialog.textContent).toContain("Your application with Trifecta Funding is ready to sign");
  expect(dialog.textContent).toContain("Hi Dana, your application with Trifecta Funding is ready to sign. You can review and sign it here: [your link]");
  expect(claimProblems(dialog.textContent ?? "")).toEqual([]);
  await press("Send");
  expect(askApplication).toHaveBeenCalledWith({ opportunity_id: 21 });
  expect(approveClientMessage).toHaveBeenCalledWith({ opportunity_id: 21, template: "application_ready", item_keys: [], reminders: false });
  expect(host.textContent).toContain("Sent to Dana. The email goes within the minute.");
});

// fix round 1 (EN933, 2): once emailed, the button says Send again (the same Send dialog)
test("Send the application, once emailed: Send again", async () => {
  await draw(createElement(ApplicationSend, { opportunityId: 21, first: "Dana", to: "Dana Wells · dana@example.test", business: "Trifecta Funding", footer: null, again: true }));
  expect(buttons("Send again")).toHaveLength(1);
  expect(buttons("Send the application")).toEqual([]);
});

// fix round 1 (EN933, 6): a card the application's link asks points at the Apply phase, by a link
test("a Missing card the application's link asks links to the Apply phase", async () => {
  const card = { id: "details", title: "Your identity numbers (secure)", line: "Not asked yet", ask: null, note: null, apply: true };
  await draw(createElement(MissingBand, {
    heading: "Missing · 1 item, for the application", cards: [card], askAll: null, requests: [], stips: [],
    to: { first: "Dana", name: "Dana Wells", email: "dana@example.test" }, business: "Trifecta Funding", footer: null, ids: { client: 7, contact: 5, opportunity: 21 },
  }));
  const item = host.querySelector("li")!;
  expect(item.querySelector("p")!.textContent).toBe("Not asked yet · the application's link in Apply asks for them");
  expect(item.querySelector<HTMLAnchorElement>('a[href="#phase-apply"]')!.textContent).toBe("the application's link in Apply");
});

test("Send the application: a refusal is said in its own words, in the dialog", async () => {
  vi.mocked(askApplication).mockResolvedValue({ ok: false, error: "Add a contact to this deal first." });
  await draw(createElement(ApplicationSend, { opportunityId: 21, first: "Dana", to: "Dana Wells · dana@example.test", business: "Trifecta Funding", footer: null }));
  await press("Send the application");
  await press("Send");
  expect(host.querySelector("dialog")!.textContent).toContain("Add a contact to this deal first.");
  expect(approveClientMessage).not.toHaveBeenCalled();
});

test("Copy link without the lender hub says why no email goes, and the message to send comes with the link", async () => {
  vi.mocked(askApplication).mockResolvedValue({ ok: true, data: { link: LINK } });
  await draw(createElement(ApplicantLinkCopy, { opportunityId: 21, first: "Dana", business: "Trifecta Funding", demo: false }));
  expect(host.textContent).toContain("Emails to clients need the lender hub, so copy Dana's application link and send it yourself.");
  await press("Get the link");
  expect(askApplication).toHaveBeenCalledWith({ opportunity_id: 21, copy: true });
  expect(host.querySelector("textarea")!.value).toBe(`Hi Dana, your application with Trifecta Funding is ready to sign. You can review and sign it here: ${window.location.origin}${LINK}`);
});

// ---------------------------------------------------------------- Must fix 2

const lenders = [{ id: 3, name: "Harbor Capital (Demo)", issuer: null }, { id: 4, name: "Summit Ridge (Demo)", issuer: null }];
const ask = { first: "Dana", to: "Dana Wells · dana@example.test", business: "Trifecta Funding", footer: null, copyLink: false };

test("Ask Dana to allow these lenders: one press asks for every lender, then approves lenders_consent_ready", async () => {
  vi.mocked(askLenderConsent).mockResolvedValue({ ok: true, data: { link: null } });
  vi.mocked(approveClientMessage).mockResolvedValue({ ok: true, data: { id: 9 } });
  await draw(createElement(ConsentAsk, { opportunityId: 21, product: "Merchant cash advance", card: false, lenders, ask }));
  expect(host.textContent).toContain("Dana has not allowed us to send the application to Harbor Capital (Demo), Summit Ridge (Demo) yet.");
  await press("Ask Dana to allow these lenders");
  expect(host.querySelector("dialog")!.textContent).toContain("Hi Dana, Trifecta Funding would like to send your application to the lenders named at this link.");
  await press("Send");
  expect(askLenderConsent).toHaveBeenCalledWith({ opportunity_id: 21, product: "Merchant cash advance", card: false, lenders: [{ lender_id: 3, issuer: null }, { lender_id: 4, issuer: null }] });
  expect(approveClientMessage).toHaveBeenCalledWith({ opportunity_id: 21, template: "lenders_consent_ready", item_keys: [], reminders: false });
  expect(host.textContent).toContain("Sent to Dana. The email goes within the minute. Package again once Dana agrees.");
});

test("Ask Dana to allow these lenders on a demo client: the link once, with the message, and no email", async () => {
  vi.mocked(askLenderConsent).mockResolvedValue({ ok: true, data: { link: LINK } });
  await draw(createElement(ConsentAsk, { opportunityId: 21, product: "Merchant cash advance", card: false, lenders, ask: { ...ask, copyLink: true } }));
  await press("Ask Dana to allow these lenders");
  expect(askLenderConsent).toHaveBeenCalledWith(expect.objectContaining({ copy: true }));
  expect(host.querySelector<HTMLInputElement>("input[readonly]")!.value).toBe(`${window.location.origin}${LINK}`);
  expect(approveClientMessage).not.toHaveBeenCalled();
});

test("with no email to send to, the line says what to add", async () => {
  await draw(createElement(ConsentAsk, { opportunityId: 21, product: "Merchant cash advance", card: false, lenders, ask: { ...ask, to: null } }));
  expect(host.textContent).toBe("Add Dana's email to ask them to allow these lenders.");
});

// ---------------------------------------------------------------- Should fix 2

test("Add an owner: checked first, then a contact of the deal's company with its share", async () => {
  vi.mocked(createContact).mockResolvedValue({ ok: true, data: { id: 31 } });
  await draw(createElement(AddOwner, { clientId: 7, companyId: 12 }));
  await press("Add the owner");
  expect(host.textContent).toContain("Enter the owner's first name");
  expect(createContact).not.toHaveBeenCalled();
  await type("first_name", "Luis");
  await type("last_name", "Ortiz");
  await type("email", "luis@example.test");
  await type("ownership_percent", "40");
  await press("Add the owner");
  expect(createContact).toHaveBeenCalledWith({ client_id: 7, company_id: 12, first_name: "Luis", last_name: "Ortiz", email: "luis@example.test", custom: { ownership_percent: 40 }, anyway: false });
  expect(host.textContent).toContain("Added Luis. Ask Luis from the list above.");
});

test("Add an owner: a contact with the email already there offers Add anyway", async () => {
  vi.mocked(createContact).mockResolvedValueOnce({ ok: false, error: "Luis Ortiz already has this email. Open their page, or add anyway." });
  vi.mocked(createContact).mockResolvedValueOnce({ ok: true, data: { id: 32 } });
  await draw(createElement(AddOwner, { clientId: 7, companyId: 12 }));
  for (const [name, value] of [["first_name", "Luis"], ["last_name", "Ortiz"], ["email", "luis@example.test"], ["ownership_percent", "101"]]) await type(name!, value!);
  await press("Add the owner");
  expect(host.textContent).toContain("Enter 1 to 100");
  await type("ownership_percent", "40");
  await press("Add the owner");
  await press("Add anyway");
  expect(vi.mocked(createContact).mock.calls.at(-1)![0]).toMatchObject({ anyway: true, custom: { ownership_percent: 40 } });
});

// ---------------------------------------------------------------- Should fix 3

test("Send the application to sign on a demo client shows the demo words and no button", async () => {
  await draw(createElement(SendApplication, { opportunityId: 21, state: "Not sent to sign yet.", again: false, demo: true }));
  expect(host.textContent).toContain("This is a typed demo client, so no calls or messages go out.");
  expect(buttons("Send the application to sign")).toEqual([]);
});

// F2-H: React passes a nested dialog's close up the tree; the consent's Send dialog sits inside the package's, so closing it must not
// close the package's result
test("a nested Modal's close leaves the outer Modal's onClose alone", async () => {
  const { Modal } = await import("@/components/calendars/shared");
  const outer = { current: null as HTMLDialogElement | null };
  const inner = { current: null as HTMLDialogElement | null };
  const closed = vi.fn();
  type Props = Parameters<typeof Modal>[0];
  const ask = createElement(Modal, { dialog: inner, title: "Ask" } as Props, "x");
  await draw(createElement(Modal, { dialog: outer, title: "Package", onClose: () => closed() } as Props, ask));
  await act(async () => {
    inner.current!.setAttribute("open", "");
    inner.current!.dispatchEvent(new Event("close"));
  });
  expect(closed).not.toHaveBeenCalled();
  await act(async () => {
    outer.current!.dispatchEvent(new Event("close"));
  });
  expect(closed).toHaveBeenCalledTimes(1);
});
