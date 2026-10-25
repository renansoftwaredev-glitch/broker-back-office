// Task R6a-1 (EN428 C9): one source each for the free-mail list and the canonical address form, in SQL. The TS copy and the pgTAP file's
// literals (which pgTAP checks against private.free_mail_domains() and private.email_canonical()) must equal the shared fixtures.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { FREE_MAIL_DOMAINS } from "@/lib/outreach/free-mail";

const json = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const freeMail = json("tests/fixtures/outreach/free-mail.json");
const addresses = json("tests/fixtures/outreach/addresses.json");

// the JSON between $tag$ and $tag$ in supabase/tests/outbound_core.test.sql
const pgtap = readFileSync("supabase/tests/outbound_core.test.sql", "utf8");
const literal = (tag: string): unknown => {
  const found = pgtap.match(new RegExp(`\\$${tag}\\$(.*?)\\$${tag}\\$`, "s"));
  if (!found) throw new Error(`no $${tag}$ literal in outbound_core.test.sql`);
  return JSON.parse(found[1]!);
};

test("FREE_MAIL_DOMAINS is free-mail.json's list, in order", () => {
  expect(FREE_MAIL_DOMAINS).toEqual(freeMail);
});

test("the pgTAP file checks private.free_mail_domains() against the same list", () => {
  expect(literal("free_mail")).toEqual(freeMail);
});

test("the pgTAP file checks private.email_canonical() against addresses.json", () => {
  expect(literal("addresses")).toEqual(addresses);
});
