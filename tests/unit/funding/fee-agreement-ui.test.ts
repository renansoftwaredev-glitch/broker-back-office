// @vitest-environment happy-dom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// F2-B fix round 1 (EN901): the staff and portal parts of the fee agreement, in a DOM, pressed as a person presses them: the Apply phase's Copy
// link on a demo client (M13), Mark funded's warning (M6), and the Sign stop's "Full name" (M9) and its focus once signed (M10).
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/links", () => ({ askFeeAgreement: vi.fn(), askApplication: vi.fn(), createDocumentLink: vi.fn() }));
vi.mock("@/lib/actions/client-messages", () => ({ approveClientMessage: vi.fn() }));
vi.mock("@/lib/actions/offers", () => ({ askClientForStips: vi.fn() }));
vi.mock("@/lib/actions/money", () => ({ markFunded: vi.fn() }));
vi.mock("@/components/funding/vault-upload", () => ({ VaultUpload: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { ApplicantLinkCopy } from "@/components/funding/deal/applicant-link-copy";
import { MissingBand } from "@/components/funding/deal/missing-band";
import { FeeAgreementSign } from "@/components/funding/fee-agreement-sign";
import { MarkFundedForm } from "@/components/funding/mark-funded-form";
import { askApplication, askFeeAgreement } from "@/lib/actions/links";
import { stillApplying } from "@/lib/funding/fee-agreement";
import { ACME_AGREEMENT } from "../../fixtures/funding/acme-agreement";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { noFeeWarning } from "@/lib/funding/money";

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.mocked(askApplication).mockReset();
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
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;
async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("M13: the Apply phase's Copy link on a demo client: Get the link, then the applicant's link shown once with Copy link", async () => {
  vi.mocked(askApplication).mockResolvedValueOnce({ ok: true, data: { link: `/d/${"t".repeat(43)}` } });
  await draw(createElement(ApplicantLinkCopy, { opportunityId: 21, first: "Dana", business: "Trifecta Funding" }));
  expect(host.textContent).toContain("This is a demo client, so no email goes. Open Dana's application with its link.");
  await act(async () => button("Get the link").click());
  expect(askApplication).toHaveBeenCalledWith({ opportunity_id: 21, copy: true }); // F2-H: made now when the file has none
  expect(host.querySelector<HTMLInputElement>("input[readonly]")!.value).toBe(`${window.location.origin}/d/${"t".repeat(43)}`);
  expect(button("Copy link")).toBeTruthy();
});

test("M13: a refusal of Get the link is said in its own words", async () => {
  vi.mocked(askApplication).mockResolvedValueOnce({ ok: false, error: "The application is sent on an open business funding file." });
  await draw(createElement(ApplicantLinkCopy, { opportunityId: 21, first: "Dana", business: "Trifecta Funding" }));
  await act(async () => button("Get the link").click());
  expect(host.querySelector('[role="status"]')!.textContent).toBe("The application is sent on an open business funding file.");
});

test("M6: Mark funded warns, in the form, when no fee consent is in force", async () => {
  const props = { clientId: 7, contactId: 5, opportunityId: 21, state: "form" as const, lenders: null, preselected: null, today: "2026-11-16", confirmation: "c.pdf", prefill: null };
  await draw(createElement(MarkFundedForm, { ...props, noFee: noFeeWarning(true, "Dana") }));
  expect(host.querySelector("form")!.textContent).toContain("No fee agreement is signed, so no fee line will be made. Ask Dana to sign it first.");
  await draw(createElement(MarkFundedForm, { ...props, noFee: null }));
  expect(host.textContent).not.toContain("no fee line will be made");
});

test("M5: one rule for still applying: the link asks the application and it is not signed yet", () => {
  expect(stillApplying({ asked: true, signed: false })).toBe(true);
  expect(stillApplying({ asked: true, signed: true })).toBe(false);
  expect(stillApplying({ asked: false, signed: false })).toBe(false);
});

test("M9, M10: the Sign stop's name is the Full name; once signed and the page drawn again, focus goes to What you signed", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ done: "signed" }), { status: 200 })));
  const signed = createElement("h2", { id: "file-signed", tabIndex: -1, key: "h" }, LINK_COPY.signedTitle);
  const stop = createElement(FeeAgreementSign, { key: "s", requestId: 25, clauses: ACME_AGREEMENT.clauses, disclosure: ["One line."], today: "Nov 16, 2026", shown: "0".repeat(64), headingClass: "" });
  await draw(createElement(Fragment, null, signed, stop));
  const name = host.querySelector<HTMLInputElement>("#agreement-name")!;
  expect(host.querySelector(`label[for="agreement-name"]`)!.textContent).toBe(LINK_COPY.agreementFullName);
  for (let n = 1; n <= 7; n += 1) await type(host.querySelector<HTMLInputElement>(`#sign-initials-${n}`)!, `D${n}`);
  await act(async () => host.querySelector<HTMLInputElement>("#agreement-erecords")!.click());
  await type(name, "Dana Whitfield");
  await act(async () => host.querySelector("form")!.requestSubmit());
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0]![1]!.body))).toMatchObject({ requestIds: [25], name: "Dana Whitfield", initials: ["D1", "D2", "D3", "D4", "D5", "D6", "D7"] });
  // the page is drawn again with the agreement signed: the Sign stop goes, What you signed stays
  await draw(createElement(Fragment, null, signed));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(document.activeElement?.id).toBe("file-signed");
});

// EN904: with no email to send (a demo client, or one without the lender hub), Ask Dana asks the agreement and shows its link once, with
// the message to send from your own email or phone, filled from fee_agreement_ready
test("EN904: with no email to send, Ask Dana shows the agreement's link once and the message to send", async () => {
  const path = `/d/${"a".repeat(43)}`;
  vi.mocked(askFeeAgreement).mockResolvedValueOnce({ ok: true, data: { link: path } });
  const card = { id: "fee_agreement", title: "Fee agreement", line: "Not signed yet", ask: { kind: "fee_agreement" as const }, note: null };
  await draw(
    createElement(MissingBand, {
      heading: "Missing · 1 item, for the application",
      cards: [card],
      askAll: null,
      requests: [],
      stips: [],
      to: { first: "Dana", name: "Dana Whitfield", email: "dana@example.test" },
      business: "Brightline",
      footer: null,
      ids: { client: 7, contact: 5, opportunity: 21 },
      copyLink: true,
    }),
  );
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Ask Dana to sign the fee agreement"]')!.click());
  expect(askFeeAgreement).toHaveBeenCalledWith({ opportunity_id: 21, copy: true });
  const url = `${window.location.origin}${path}`;
  expect(host.querySelector<HTMLInputElement>("input[readonly]")!.value).toBe(url);
  expect(host.querySelector("textarea")!.value).toBe(`Hi Dana, please read and sign Brightline's fee agreement for your funding file here: ${url}`);
  expect(button("Copy link")).toBeTruthy();
  expect(host.querySelector("dialog[open]")).toBeNull(); // no Send dialog
});
