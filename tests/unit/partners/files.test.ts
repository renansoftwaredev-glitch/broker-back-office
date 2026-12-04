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
