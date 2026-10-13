import { expect, test } from "vitest";
import { CONSENT_LINE, DISCLOSURE_VERSION, disclosureSha256, disclosureText, EXCLUDED_KINDS } from "@/lib/signing/disclosure";

const business = { name: "Bright Plumbing", replyTo: "office@bright.example" };

test("the disclosure covers paper, withdrawal and its fee, scope, how to withdraw and update the email, paper copy fee, and what you need", () => {
  const lines = disclosureText(business);
  expect(lines).toHaveLength(6);
  const [paper, withdraw, scope, contact, copy, needs] = lines as [string, string, string, string, string, string];
  expect(paper).toMatch(/paper/i);
  expect(withdraw).toMatch(/Ask for paper instead/);
  expect(withdraw).toMatch(/no fee/i);
  expect(withdraw).toMatch(/Bright Plumbing/);
  expect(withdraw).toMatch(/link will stop working/i);
  expect(scope).toMatch(/this document only/i);
  expect(contact).toMatch(/office@bright\.example/);
  expect(contact).toMatch(/email address/i);
  expect(copy).toMatch(/free of charge/i);
  expect(needs).toMatch(/browser/i);
  expect(needs).toMatch(/PDF/);
  expect(CONSENT_LINE).toBe("I agree to use electronic records and signatures for this document, and I could open and read it above.");
  // without a reply address the page still says how to reach the business
  expect(disclosureText({ name: "Bright Plumbing", replyTo: "" })[3]).toMatch(/reply to the email/i);
});

// The text a signer agreed to is kept by its hash and version. Any change to the wording changes this hash: give it a new
// DISCLOSURE_VERSION (§7001(c)(1)(D)), then update the pinned hash here.
test("changing the text needs a new version", () => {
  expect(DISCLOSURE_VERSION).toBe(1);
  const hash = disclosureSha256(disclosureText({ name: "{business}", replyTo: "{replyTo}" }));
  expect(hash).toMatch(/^[0-9a-f]{64}$/);
  expect(hash).toBe(PINNED_V1);
  expect(disclosureSha256(disclosureText(business))).not.toBe(hash);
});

test("the exclusions list names a notary or witness", () => {
  expect(EXCLUDED_KINDS).toContain("needs a notary or witness");
  expect(EXCLUDED_KINDS).toContain("power of attorney");
  expect(EXCLUDED_KINDS.some((k) => /negotiable instrument/.test(k))).toBe(true);
  expect(EXCLUDED_KINDS.some((k) => /will/.test(k))).toBe(true);
});

const PINNED_V1 = "18c8fadc20c43738539a47582d1029d49ac46e7206f1fc3b6be8d8c9ba190bcb";
