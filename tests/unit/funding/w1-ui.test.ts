// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Task W-1 (rulings EN938 to EN940): the small usability fixes the 10/10 walk-through found, in a DOM. (a) a deal saved from the staff form is
// the saving member's; (b) the staff form's hints speak to staff about the applicant, and the file's State says plainly which state; (c) on
// a new file whose next step is Send the application, that headline is the one primary button: the Missing band's asks and the Apply
// phase's Send are secondary.
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("@/lib/actions/links", () => ({ askApplication: vi.fn(), askLenderConsent: vi.fn(), askFeeAgreement: vi.fn(), createDocumentLink: vi.fn() }));
vi.mock("@/lib/actions/companies", () => ({ createCompany: vi.fn(), updateCompany: vi.fn() }));
vi.mock("@/lib/actions/contacts", () => ({ createContact: vi.fn(), updateContact: vi.fn() }));
vi.mock("@/lib/actions/opportunities", () => ({ createOpportunity: vi.fn() }));
vi.mock("@/lib/actions/offers", () => ({ askClientForStips: vi.fn() }));
vi.mock("@/lib/actions/client-messages", () => ({ approveClientMessage: vi.fn(), cancelClientMessages: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { StaffApplyForm } from "@/components/funding/apply/staff-form";
import { ApplicationSend } from "@/components/funding/deal/applicant-link-copy";
import { askLabel } from "@/lib/funding/deal-facts";
import { MissingBand } from "@/components/funding/deal/missing-band";
import { createCompany } from "@/lib/actions/companies";
import { createContact } from "@/lib/actions/contacts";
import { askApplication } from "@/lib/actions/links";
import { createOpportunity } from "@/lib/actions/opportunities";
import { toFieldDefs } from "@/lib/fields/form";
import b2b from "../../../packs/base/b2b.json";
import funding from "../../../packs/overlays/funding.json";

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
const draw = async (node: Parameters<Root["render"]>[0]) => act(async () => root!.render(node));
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;
// the primary style is the filled one; a secondary button is the outline one (src/components/ui/button.tsx)
const primary = (b: HTMLButtonElement) => b.classList.contains("bg-primary");
// the client's field definitions as the staff page reads them: the base and funding packs' (packs/base/b2b.json, packs/overlays/funding.json)
type PackField = { object: string; key: string; label: string; type: string; options?: string[]; required: boolean };
const PACK = [...b2b.fields, ...funding.fields] as PackField[];
const of = (object: string) => toFieldDefs(PACK.filter((f) => f.object === object).map((f) => ({ ...f, options: f.options ?? null })));
const FORM = { clientId: 7, pipelineId: 2, stageId: 3, lenders: [], summary: null, todayIso: "2026-11-17", fields: { company: of("company"), contact: of("contact"), deal: of("opportunity") } };

// ---------------------------------------------------------------- (a)

test("(a) a deal saved from the staff form has the saving member as its owner", async () => {
  vi.mocked(createCompany).mockResolvedValue({ ok: true, data: { id: 31 } });
  vi.mocked(createContact).mockResolvedValue({ ok: true, data: { id: 41 } });
  vi.mocked(createOpportunity).mockResolvedValue({ ok: true, data: { id: 51 } });
  vi.mocked(askApplication).mockResolvedValue({ ok: true, data: { link: null } });
  await draw(createElement(StaffApplyForm, { ...FORM, ownerId: "11111111-1111-1111-1111-111111111111" }));
  const set = (name: string, value: string) => {
    const field = host.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
    field.value = value;
  };
  for (const [name, value] of [
    ["first_name", "Dana"], ["last_name", "Wells"], ["email", "dana@example.test"], ["phone", "(212) 555-0187"], ["ownership_percent", "60"],
    ["legal_name", "Wells Bakery LLC"], ["entity_type", "LLC"], ["industry", "Bakery"], ["state", "NY"], ["started_month", "03"], ["started_year", "2019"],
    ["monthly_sales", "40,000"], ["credit_range", "700-749"], ["amount", "60,000"], ["use_of_funds", "A second oven"], ["kind", "Term loan"],
  ]) set(name!, value!);
  host.querySelector<HTMLInputElement>('[name="business_purpose"]')!.checked = true;
  await act(async () => button("Save the application").click());
  expect(createOpportunity).toHaveBeenCalledTimes(1);
  expect(vi.mocked(createOpportunity).mock.calls[0]![0]).toMatchObject({ client_id: 7, contact_id: 41, company_id: 31, owner_user_id: "11111111-1111-1111-1111-111111111111" });
  expect(push).toHaveBeenCalledWith("/clients/7/opportunities/51");
});

// ---------------------------------------------------------------- (b)

test("(b) the staff form's words speak to staff about the applicant: no \"your\", none of the applicant's hints", () => {
  const text = renderToStaticMarkup(createElement(StaffApplyForm, { ...FORM, ownerId: "11111111-1111-1111-1111-111111111111" }))
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'");
  expect(text).not.toMatch(/\byour\b/i);
  for (const old of [
    "Your formation papers say which", "We check it against your statements", "Your best estimate", "Leave blank if you do not take cards",
    "Nothing is checked until you agree on the last step", "We rent it", "We have a mortgage on it", // EN942 (4): the place choices too
  ]) {
    expect(text, old).not.toContain(old);
  }
  for (const now of [
    "Often the same state. The formation papers say which.", "Money into the business account in a normal month. It is checked against the statements.",
    "The applicant's best estimate. If the business is newer, the sales since it started.", "Leave blank if the business does not take cards.",
    "A range is enough. Nothing is checked until the applicant agrees on the application's last step.", "The place of business", "Are the business's sales seasonal?",
    "The business rents it", "The business has a mortgage on it",
  ]) {
    expect(text, now).toContain(now);
  }
});

test("(b) the file's State says plainly which state, for the file's pipeline; any other label as the pack has it", () => {
  const pack = "State (business: principal place of business; personal: where the person lives)";
  expect(askLabel("state", pack, "business_funding")).toBe("State (The state where the business mainly works.)");
  expect(askLabel("state", pack, "personal_funding")).toBe("State (The state where the person lives.)");
  expect(askLabel("product", "Product", "business_funding")).toBe("Product");
});

// ---------------------------------------------------------------- (c)

const CARDS = [
  { id: "statements", title: "Business bank statements", line: "Not asked yet", ask: null, note: null, apply: true },
  { id: "fee_agreement", title: "Fee agreement", line: "Not signed yet", ask: { kind: "fee_agreement" as const }, note: null, apply: true },
];
const BAND = {
  heading: "Missing · 2 items", cards: CARDS, askAll: { documents: [{ key: "articles", title: "Articles of organization", class: "business_document" as const }], stips: [] }, requests: [], stips: [],
  to: { first: "Dana", name: "Dana Wells", email: "dana@example.test" }, business: "Trifecta Funding", footer: null, ids: { client: 7, contact: 5, opportunity: 21 },
};

test("(c) on a new file the Missing band's asks are secondary; elsewhere they stay primary", async () => {
  await draw(createElement(MissingBand, { ...BAND, quiet: true } as Parameters<typeof MissingBand>[0]));
  const asks = [...host.querySelectorAll("button")].filter((b) => /^Ask Dana/.test(b.textContent?.trim() ?? ""));
  expect(asks.map((b) => b.textContent?.trim())).toEqual(["Ask Dana for articles of organization", "Ask Dana"]);
  expect(asks.map(primary)).toEqual([false, false]);
  await draw(createElement(MissingBand, BAND as Parameters<typeof MissingBand>[0]));
  expect([...host.querySelectorAll("button")].filter((b) => /^Ask Dana/.test(b.textContent?.trim() ?? "")).map(primary)).toEqual([true, true]);
});

test("(c) the Apply phase's Send the application is secondary when the headline says it", async () => {
  const send = { opportunityId: 21, first: "Dana", to: "Dana Wells · dana@example.test", business: "Trifecta Funding", footer: null };
  await draw(createElement(ApplicationSend, { ...send, quiet: true }));
  expect(primary(button("Send the application"))).toBe(false);
  await draw(createElement(ApplicationSend, send));
  expect(primary(button("Send the application"))).toBe(true);
});
