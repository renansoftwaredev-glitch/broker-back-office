// Broker P1 Task 2 (spec 6.1): the "Become a partner" form's rules and the three signup emails, word for word.
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.stubEnv("APP_URL", "https://app.example.test");
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
const { parseSignup } = await import("@/lib/partners/signup");
const { partnerRequestEmail, signupConfirmEmail, signupDeclinedEmail } = await import("@/lib/partners/mail");

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries({ name: "Ann Agent", company: "Agent Co", email: " ANN@Example.test ", phone: "(212) 555-0100", website: "", ...fields }))
    data.set(k, v);
  return data;
};

test("reads the four fields, with the email lowercased and the phone as +1", () => {
  expect(parseSignup(form({}))).toEqual({ ok: true, data: { name: "Ann Agent", company: "Agent Co", email: "ann@example.test", phone: "+12125550100" } });
});

test("refuses a filled honeypot, a one-letter name, a bad email and a short phone", () => {
  expect(parseSignup(form({ website: "http://spam.example" }))).toEqual({ ok: false, trap: true });
  expect(parseSignup(form({ name: "A" }))).toEqual({ ok: false, trap: false });
  expect(parseSignup(form({ email: "ann@" }))).toEqual({ ok: false, trap: false });
  expect(parseSignup(form({ phone: "555-0100" }))).toEqual({ ok: false, trap: false });
  expect(parseSignup(form({ company: "<b>Co</b>" }))).toEqual({ ok: false, trap: false });
});

test("the confirm email: who asked, the one-use link for 24 hours", () => {
  const mail = signupConfirmEmail({ name: "Ann Agent", program: "Acme Funding", code: "acmeprog1", token: "T".repeat(43) });
  expect(mail.subject).toBe("Confirm your partner request for Acme Funding");
  expect(mail.body).toContain(`/partners/acmeprog1/join/${"T".repeat(43)}`);
  expect(mail.body).toContain("The link works once, for 24 hours.");
  expect(mail.body).toContain("If you did not ask to become a partner, you can ignore this email.");
});

test("the broker's email names the person and company and links to Partners", () => {
  const mail = partnerRequestEmail({ clientId: 7, name: "Ann Agent", company: "Agent Co", email: "ann@example.test", phone: "+12125550100" });
  expect(mail.subject).toBe("New partner request: Ann Agent, Agent Co");
  expect(mail.body).toContain("ann@example.test");
  expect(mail.body).toContain("/clients/7/funding/partners");
  expect(mail.body).toContain("Approve or decline it on the Partners page");
});

test("the decline email says it plainly", () => {
  const mail = signupDeclinedEmail({ name: "Ann Agent", program: "Acme Funding" });
  expect(mail.subject).toBe("Your partner request");
  expect(mail.body).toContain("Thanks for your interest. Acme Funding is not adding new partners right now.");
});
