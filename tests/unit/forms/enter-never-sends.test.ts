// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { LinkPanel } from "@/components/funding/link-panel";
import { RequestPaymentForm, SendMessageForm } from "@/components/request-payment";
import { pressEnter } from "./enter";

// Task QF-6 fix round 1 (review concern c): the forms whose only submit button sends something to a contact or records something for
// good never send on Enter in a field, as the invoice editor: Request a payment and Send a message (the contact page), Record the revocation
// and Send back to the client (the deal page's link panel). Each real form in a DOM, with the browsers' Enter played by pressEnter: an Enter
// the form does not cancel clicks its Send button, so the action mocks see the send. A press of the button itself still sends; Enter in a
// message still makes a new line. Each cancel check is soft, so a form that does not cancel Enter fails on what it sent too (review M4).
// The browsers' own Enter is the e2e's (contact-forms-enter.editor.spec.ts, funding-link-lenders.editor.spec.ts).
const actions = vi.hoisted(() => ({
  requestPayment: vi.fn(),
  sendContactMessage: vi.fn(),
  reviewDocumentRequest: vi.fn(),
  revokeAuthorization: vi.fn(),
}));
vi.mock("@/lib/actions/payments", () => ({ requestPayment: actions.requestPayment }));
vi.mock("@/lib/actions/messages", () => ({ sendContactMessage: actions.sendContactMessage }));
vi.mock("@/lib/actions/links", () => ({
  createDocumentLink: vi.fn(),
  reviewDocumentRequest: actions.reviewDocumentRequest,
  revokeAuthorization: actions.revokeAuthorization,
  turnOffDocumentLink: vi.fn(),
}));
vi.mock("@/lib/actions/vault", () => ({ beginVaultUpload: vi.fn(), finishVaultUpload: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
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
// the real keys a person types into a field (React reads the value from the input event)
function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  act(() => {
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!;
    set.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const sent = { ok: true, data: { message_id: 1, status: "sent" } };
const button = (host: Element, words: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === words)!;

test("Request a payment: Enter in the amount, what it is for, the deposit box or the channel sends nothing; Send sends", async () => {
  actions.requestPayment.mockResolvedValue(sent);
  const host = render(createElement(RequestPaymentForm, { contactId: 2, hasPhone: true, statusOnly: false }));
  type(host.querySelector<HTMLInputElement>("#pay-amount")!, "75");
  type(host.querySelector<HTMLInputElement>("#pay-description")!, "Duct sealing");
  for (const target of ["#pay-amount", "#pay-description", 'input[name="pay-deposit"]', 'input[name="pay-channel"][value="email"]']) {
    expect.soft(pressEnter(host.querySelector(target)!), target).toBe(true);
  }
  expect(actions.requestPayment).not.toHaveBeenCalled();
  await act(async () => button(host, "Send").click());
  expect(actions.requestPayment).toHaveBeenCalledTimes(1);
});

test("Send a message: Enter in the subject or on the channel sends nothing, Enter in the message is a new line; Send sends", async () => {
  actions.sendContactMessage.mockResolvedValue(sent);
  const host = render(createElement(SendMessageForm, { contactId: 2, hasPhone: false, statusOnly: false }));
  type(host.querySelector<HTMLInputElement>("#msg-subject")!, "Booked");
  type(host.querySelector<HTMLTextAreaElement>("#msg-body")!, "Your visit is on Friday.");
  expect.soft(pressEnter(host.querySelector("#msg-subject")!)).toBe(true);
  expect.soft(pressEnter(host.querySelector('input[name="msg-channel"][value="email"]')!)).toBe(true);
  expect(pressEnter(host.querySelector("#msg-body")!)).toBe(false); // a new line: the textarea keeps its Enter
  expect(actions.sendContactMessage).not.toHaveBeenCalled();
  await act(async () => button(host, "Send").click());
  expect(actions.sendContactMessage).toHaveBeenCalledTimes(1);
});

test("the link panel: Enter in Why replace or in the revocation's note records nothing; their buttons still do", async () => {
  actions.reviewDocumentRequest.mockResolvedValue({ ok: true, data: null });
  actions.revokeAuthorization.mockResolvedValue({ ok: true, data: null });
  const host = render(
    createElement(LinkPanel, {
      clientId: 1, contactId: null, opportunityId: 3, business: "Acme", firstName: "Ana", checklist: [], publishedKinds: [], targets: [], figures: {},
      product: null, canReview: true, grants: [{ id: 9, kind: "data_sharing", given: "Nov 12, 2026", inForce: true }],
      links: [{ id: 4, made: "Nov 12, 2026", expires: "Nov 26, 2026", state: "active", requests: [{ id: 5, kind: "document", title: "Bank statements", status: "received", reason: null }] }],
    }),
  );
  const why = host.querySelector<HTMLInputElement>("#replace_reason_5")!;
  type(why, "Page 2 is missing");
  expect.soft(pressEnter(why)).toBe(true);
  const note = host.querySelector<HTMLInputElement>("#revoke_note_9")!;
  type(note, "The client asked by phone");
  expect.soft(pressEnter(note)).toBe(true);
  expect(actions.reviewDocumentRequest).not.toHaveBeenCalled();
  expect(actions.revokeAuthorization).not.toHaveBeenCalled();
  await act(async () => button(host, "Send back to the client").click());
  expect(actions.reviewDocumentRequest).toHaveBeenCalledWith({ id: 5, status: "replace", reason: "Page 2 is missing" });
  await act(async () => button(host, "Record the revocation").click());
  expect(actions.revokeAuthorization).toHaveBeenCalledWith({ id: 9, note: "The client asked by phone" });
});
