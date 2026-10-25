// Task R6a-1 (EN428 C9): free-mail and ISP domains are never a domain block or a dedupe key.
import { expect, test } from "vitest";
import { isFreeMail } from "@/lib/outreach/free-mail";

test("a free-mail domain counts in any case, with a trailing dot or spaces", () => {
  expect(isFreeMail("GMAIL.com.")).toBe(true);
  expect(isFreeMail(" outlook.com ")).toBe(true);
  expect(isFreeMail("zohomail.com")).toBe(true);
});

// fix round 1, M4: a leading www. goes, as private.outreach_block_write drops it
test("a free-mail domain written with www. counts too", () => {
  expect(isFreeMail("www.Gmail.com")).toBe(true);
  expect(isFreeMail(" WWW.yahoo.com. ")).toBe(true);
});

test("a business's own domain, or one that only contains a free-mail name, does not", () => {
  expect(isFreeMail("acme-plumbing.com")).toBe(false);
  expect(isFreeMail("gmail.com.example")).toBe(false);
  expect(isFreeMail("mail.gmail.co")).toBe(false);
  expect(isFreeMail("")).toBe(false);
});
