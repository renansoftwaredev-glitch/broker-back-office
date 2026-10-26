// Task R6a-4 (spec pipeline step 8, feasibility §6 item 3): a "will not share" notice for email or personal information refuses the address;
// an SMS-only consent notice (about phone numbers) does not; the CCPA "Do Not Sell" link alone is not a notice.
import { expect, test } from "vitest";
import { noTransferNotice } from "@/lib/outreach/site/notice";

test("the brief's cases", () => {
  expect(noTransferNotice("We will never sell or share your email address")).toBe("email");
  expect(noTransferNotice("Mobile opt-in data will not be shared with third parties")).toBe("sms_only");
  expect(noTransferNotice("Do Not Sell My Personal Information")).toBeNull();
});

test.each([
  "We do not sell, trade, or otherwise transfer to outside parties your personally identifiable information.",
  "Your personal information will not be shared with anyone.",
  "We don't rent or sell e-mail addresses.",
  "Your details are never sold.",
  "No personal information is ever sold to third parties.",
  "Privacy Policy We will not disclose your contact information to others.",
])("an email or personal-information notice: %s", (text) => {
  expect(noTransferNotice(text)).toBe("email");
});

test.each([
  "No mobile information will be shared with third parties or affiliates for marketing or promotional purposes.",
  "Text messaging originator opt-in data and consent will not be shared with any third parties.",
  "SMS consent and phone numbers will not be sold.",
])("an SMS-only notice: %s", (text) => {
  expect(noTransferNotice(text)).toBe("sms_only");
});

test.each([
  "Do Not Sell or Share My Personal Information",
  "Do not sell my info",
  "If you do not want us to share your data, write to us.",
  "We share your information with the partners who book your visit.",
  "We never sleep: call any time.",
  "",
])("no notice: %s", (text) => {
  expect(noTransferNotice(text)).toBeNull();
});

test("an email notice beside an SMS notice is an email notice; a notice beside the CCPA link still counts", () => {
  expect(noTransferNotice("Mobile opt-in data will not be shared. We will never sell your email address.")).toBe("email");
  expect(noTransferNotice("Do Not Sell My Personal Information Privacy Policy We will never sell your email address.")).toBe("email");
});
