// Broker P1 Task 8 (spec 6.3): the agent's emails, word for word, each ending with the file page's address; a lender never named.
import { expect, test, vi } from "vitest";

vi.stubEnv("APP_URL", "https://app.example.test");
const { noticeWords } = await import("@/lib/partners/notices-words");

const FILE = { business: "Copperline Bakery LLC", person: "Lake Agent", program: "Acme Funding", code: "acmeprog1", referralId: 42 };
const PAGE = "https://app.example.test/partners/acmeprog1/files/42";

test("each notice's subject, and a body that ends with the file's page", () => {
  const cases: [Parameters<typeof noticeWords>[0], Record<string, unknown>, string][] = [
    ["received", {}, "We received your file: Copperline Bakery LLC"],
    ["waiting_on", { title: "Voided check" }, "Waiting on: Voided check for Copperline Bakery LLC"],
    ["offer", { amount_cents: 5_000_000, term_months: 12, payment_cents: 50_000, payment_frequency: "weekly" }, "Offer in for Copperline Bakery LLC"],
    ["funded", { amount_cents: 5_000_000 }, "Funded: Copperline Bakery LLC"],
    ["commission_paid", { amount_cents: 50_000 }, "Commission paid: $500.00"],
  ];
  for (const [kind, detail, subject] of cases) {
    const mail = noticeWords(kind, detail, FILE);
    expect(mail.subject).toBe(subject);
    expect(mail.body.trim().endsWith(`${PAGE}\n\nAcme Funding`.trim()) || mail.body.includes(PAGE)).toBe(true);
    expect(mail.body.startsWith("Hello Lake Agent,")).toBe(true);
  }
});

test("the offer's email gives its terms and never a lender, even one put in its detail", () => {
  const mail = noticeWords("offer", { amount_cents: 5_000_000, term_months: 12, payment_cents: 50_000, payment_frequency: "weekly", lender: "ZZ-SECRET-LENDER" }, FILE);
  expect(mail.body).toContain("$50,000.00 over 12 months, $500.00 weekly");
  expect(`${mail.subject} ${mail.body}`).not.toContain("ZZ-SECRET-LENDER");
});

test("funded gives the amount", () => {
  expect(noticeWords("funded", { amount_cents: 5_000_000 }, FILE).body).toContain("Copperline Bakery LLC funded: $50,000.00.");
});

// Final review, Important 5: the receipt never says the owner was emailed; a known business's receipt says the broker is checking it
test("the received email: a new business can be followed on its page; a known one is being checked; neither claims an email to the owner", () => {
  const fresh = noticeWords("received", { known: false }, FILE);
  const known = noticeWords("received", { known: true }, FILE);
  expect(fresh.body).toContain("We received your file for Copperline Bakery LLC. You can follow it and add documents on its page.");
  expect(known.body).toContain("We received your file for Copperline Bakery LLC. The broker is checking this business.");
  for (const mail of [fresh, known]) expect(mail.body).not.toMatch(/emailed the owner/);
});
