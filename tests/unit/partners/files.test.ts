// Broker P1 Task 5 (spec 6.2): the "Send a file" form's rules, and the owner's "Finish your application" email, a system template.
import { expect, test } from "vitest";
import { CLIENT_TEMPLATES, isSystemTemplate } from "@/lib/funding/templates";
import { parseSendFile } from "@/lib/partners/files";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  const base = { business_name: "Copperline Bakery LLC", first_name: "Dana", last_name: "Copperline", email: "Dana@Copperline.test", phone: "212 555 0187",
                 amount: "$25,000", purpose: "Equipment", owner_tick: "on", consent_tick: "on" };
  for (const [k, v] of Object.entries({ ...base, ...fields })) data.set(k, v);
  return data;
};

test("reads the business, the owner, the amount in cents and the use of funds", () => {
  expect(parseSendFile(form({}))).toEqual({
    ok: true,
    data: { business_name: "Copperline Bakery LLC", first_name: "Dana", last_name: "Copperline", email: "dana@copperline.test", phone: "+12125550187",
            amount_cents: 2_500_000, purpose: "Equipment" },
  });
});

test("the amount is 1,000 to 10,000,000 dollars; both ticks are needed", () => {
  expect(parseSendFile(form({ amount: "999" })).ok).toBe(false);
  expect(parseSendFile(form({ amount: "10000001" })).ok).toBe(false);
  expect(parseSendFile(form({ amount: "12.5k" })).ok).toBe(false);
  expect(parseSendFile(form({ amount: "10,000,000" })).ok).toBe(true);
  expect(parseSendFile(form({ owner_tick: "" })).ok).toBe(false);
  expect(parseSendFile(form({ consent_tick: "" })).ok).toBe(false);
  expect(parseSendFile(form({ purpose: "Vacation" })).ok).toBe(false);
});

test("the owner's email is a system template that names only the business and carries the link", () => {
  expect(isSystemTemplate("application_from_partner")).toBe(true);
  expect(CLIENT_TEMPLATES.application_from_partner).toEqual({
    content_class: "document",
    subject: "Finish your funding application with {business}",
    body: "Hi {first_name}, your funding request with {business} is started. Finish the application, sign it, and add any missing documents here: {link}",
  });
});

// Broker P1 Task 6 (spec 6.2 step 5): what the agent's file page says, per state; a lender's name never reaches it.
import { agentFileView, type AgentFileRaw } from "@/lib/partners/files";

const RAW: AgentFileRaw = {
  business: "Copperline Bakery LLC",
  opened_at: "2026-12-04T15:00:00Z",
  stage: "New Application",
  state: "open",
  waiting_on: [
    { request_id: 7, title: null, class: "bank_statement", status: "needed" },
    { request_id: 8, title: "Voided check", class: null, status: "replace" },
  ],
  offers: [{ amount_cents: 5_000_000, term_months: 12, payment_cents: 50_000, payment_frequency: "weekly", total_repayment_cents: 6_000_000 }],
  funded: null,
  commission: { expected_cents: null, paid_cents: 0, earns: true },
  uploads: [{ name: "bank-statement-1.pdf", at: "2026-12-04T16:00:00Z" }],
};

test("an open file: its stage, what it waits on, the offers' terms, the commission not set yet", () => {
  const view = agentFileView(RAW, "America/Chicago");
  expect(view.headline).toBe("In progress: New Application");
  expect(view.waiting).toEqual([{ requestId: 7, label: "Waiting on: Bank statement" }, { requestId: 8, label: "Waiting on: Voided check" }]);
  expect(view.offers).toEqual([{ amount: "$50,000.00", term: "12 months", payment: "$500.00 weekly", total: "$60,000.00" }]);
  expect(view.commission).toEqual({ expected: "Set when the file funds", paid: "$0.00" });
  expect(view.uploads).toEqual([{ name: "bank-statement-1.pdf", at: "Dec 4, 2026" }]);
});

test("each state's headline", () => {
  const headline = (state: AgentFileRaw["state"], extra: Partial<AgentFileRaw> = {}) => agentFileView({ ...RAW, state, ...extra }, "America/Chicago").headline;
  expect(headline("received_check")).toBe("Received. The broker is checking this business.");
  expect(headline("declined")).toBe("The broker did not credit this file to you.");
  expect(headline("lost")).toBe("Not a fit");
  expect(headline("stopped")).toBe("Stopped by the business owner");
  const funded = agentFileView({ ...RAW, state: "funded", funded: { amount_cents: 5_000_000, on: "2026-12-01" }, commission: { expected_cents: 50_000, paid_cents: 50_000, earns: true } }, "America/Chicago");
  expect(funded.headline).toBe("Funded");
  expect(funded.funded).toBe("$50,000.00 on Dec 1, 2026");
  expect(funded.commission).toEqual({ expected: "$500.00", paid: "$500.00" });
  expect(agentFileView({ ...RAW, commission: { expected_cents: null, paid_cents: 0, earns: false } }, "America/Chicago").commission).toBeNull();
});

test("a lender's name on a raw offer never reaches the view", () => {
  const raw = { ...RAW, offers: [{ ...RAW.offers[0]!, lender: "ZZ-SECRET-LENDER", lender_id: 9 }] } as unknown as AgentFileRaw;
  expect(JSON.stringify(agentFileView(raw, "America/Chicago"))).not.toContain("ZZ-SECRET-LENDER");
});
