// Task R6f-3 fix round (Ruling EN503): the engine's invoice send is a system email, which the send gate lets reach a prospect (C249).
// sendIssuedInvoice marks it for message_begin ("system": "invoice", with no person); a one-off message of anyone else carries no mark.
import { expect, test, vi } from "vitest";

vi.mock("@/lib/payments/invoice-link", () => ({ issueInvoiceLink: async () => "https://app.example.test/i/tok" }));

import { sendOneOff } from "@/lib/automation/one-off";
import type { EmailSender } from "@/lib/connectors/email";
import type { Tables } from "@/lib/database.types";
import { type SendableInvoice, sendIssuedInvoice } from "@/lib/payments/send";

const INVOICE: SendableInvoice = {
  id: 41, client_id: 7, contact_id: 3, number: "1007", kind: "invoice", status: "open", provider: "manual", provider_invoice_id: null, provider_tried_at: null,
  total_cents: 9_500, amount_paid_cents: 0, description: "Lawn care", due_on: null, title: null, hosted_url: null, sent_at: null, lines: [], discount: null,
  discount_cents: 0, coupon_id: null, coupon_code: null, coupon_cents: 0, taxes: [], tax_inclusive: false,
} as unknown as SendableInvoice;
const settings = { email_provider: "gmail" } as Tables<"messaging_settings">;
const email: EmailSender = { send: async () => ({ providerId: "never" }) } as unknown as EmailSender;

// the scoped client: the invoice and its contact read, and what message_begin is asked (it refuses, so nothing is sent or recorded)
function fakeDb() {
  const begun: Record<string, unknown>[] = [];
  const read = (table: string) =>
    table === "invoices" ? INVOICE : { first_name: "Maria", last_name: null, email: "maria@harborair.example" };
  const db = {
    select: (table: string) => ({ eq: () => ({ maybeSingle: async () => ({ data: read(table), error: null }) }) }),
    rpc: async (name: string, args: { p_send: Record<string, unknown> }) => {
      if (name !== "message_begin") throw new Error(`unexpected ${name}`);
      begun.push(args.p_send);
      return { data: { go: false, decision: "block", reason: "OB053" }, error: null };
    },
  };
  return { db: db as never, begun };
}

test("the engine's invoice send asks message_begin as a system email, with no person", async () => {
  const { db, begun } = fakeDb();
  const client = { name: "Trifecta", timezone: "America/New_York", booking_url: null, review_url: null, pack_key: "ai-agency", demo: false, location: null, settings, statusOnly: false };
  expect(await sendIssuedInvoice(db, INVOICE.id, client, { email })).toEqual({ outcome: "failed", code: "OB053" });
  expect(begun).toEqual([expect.objectContaining({ system: "invoice", user_id: null, channel: "email", purpose: "transactional" })]);
});

test("any other one-off message carries no system mark", async () => {
  const { db, begun } = fakeDb();
  const to = {
    clientId: 7, contactId: 3, client: { name: "Trifecta", timezone: "America/New_York", booking_url: null, review_url: null, pack_key: "ai-agency", demo: false },
    contact: { first_name: "Maria", last_name: null, email: "maria@harborair.example" }, location: null, settings,
  };
  await sendOneOff(db, to, { channel: "email", subject: "Hello", body: "Hi", requestId: "8d1f6a52-3c1e-4b7a-9f00-1a2b3c4d5e6f", userId: null }, { email });
  expect(begun).toHaveLength(1);
  expect(begun[0]).not.toHaveProperty("system");
});
