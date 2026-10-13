import { expect, test } from "vitest";
import { dmarcProblem, organizationalDomain } from "@/lib/connectors/dmarc";

// The DMARC warning on the Resend card (engine Task 58): a From domain outside the verified domain's organizational domain fails DMARC
// alignment, and p=reject or p=quarantine tells inboxes to refuse or bin it (the failure GHL documents, research section 3).
const WARNING = "Your domain tells inboxes to refuse mail that does not match it. Send from mail.example.com, or set DMARC to p=none while you test.";

test("p=reject with a From outside the verified domain warns", () => {
  expect(dmarcProblem("other.com", "mail.example.com", ["v=DMARC1; p=reject; rua=mailto:dmarc@other.com"])).toBe(WARNING);
  expect(dmarcProblem("other.com", "mail.example.com", ["v=DMARC1;p=quarantine"])).toBe(WARNING);
  // tags in any case and spacing; only the DMARC record of several TXT records counts
  expect(dmarcProblem("other.com", "mail.example.com", ["google-site-verification=abc", "V=DMARC1 ; P = Reject"])).toBe(WARNING);
});

test("a From on the verified domain or p=none passes", () => {
  expect(dmarcProblem("mail.example.com", "mail.example.com", ["v=DMARC1; p=reject"])).toBeNull();
  // relaxed alignment: the same organizational domain aligns
  expect(dmarcProblem("example.com", "mail.example.com", ["v=DMARC1; p=reject"])).toBeNull();
  expect(dmarcProblem("news.shop.co.uk", "shop.co.uk", ["v=DMARC1; p=reject"])).toBeNull();
  expect(dmarcProblem("other.com", "mail.example.com", ["v=DMARC1; p=none"])).toBeNull();
  expect(organizationalDomain("a.b.example.com")).toBe("example.com");
  expect(organizationalDomain("news.shop.co.uk")).toBe("shop.co.uk");
  expect(organizationalDomain("Example.COM.")).toBe("example.com");
});

test("no DMARC record passes", () => {
  expect(dmarcProblem("other.com", "mail.example.com", null)).toBeNull();
  expect(dmarcProblem("other.com", "mail.example.com", [])).toBeNull();
  expect(dmarcProblem("other.com", "mail.example.com", ["v=spf1 include:amazonses.com ~all"])).toBeNull();
});
