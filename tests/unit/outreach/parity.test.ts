// Task R6a-1 (EN428 C9): one source each for the free-mail list and the canonical address form, in SQL. The TS copy and the pgTAP file's
// literals (which pgTAP checks against private.free_mail_domains() and private.email_canonical()) must equal the shared fixtures.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { SHARED_HOSTS, SITE_BUILDERS } from "@/lib/business-audit/hosts";
import { FREE_MAIL_DOMAINS } from "@/lib/outreach/free-mail";
import { OB_WORDS_FL } from "@/lib/outreach/words";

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

// Task R6b-1 (EN428 C8): the one SQL copy of OB_WORDS_FL, private.ob_words(), is checked by pgTAP against this literal, in order
test("the pgTAP file checks private.ob_words() against OB_WORDS_FL, in order", () => {
  const sql = readFileSync("supabase/tests/outreach_checks.test.sql", "utf8");
  const found = sql.match(/\$ob_words\$(.*?)\$ob_words\$/);
  expect(found, "no $ob_words$ literal in outreach_checks.test.sql").not.toBeNull();
  expect(JSON.parse(found![1]!)).toEqual(OB_WORDS_FL);
});

// fix round 1, M4: the canonical form is JavaScript's own trim and lower case, then no trailing dot, so a TS copy built on them
// (R6a-4's normaliseAddress) agrees with SQL on every pair, Unicode spaces and capitals included
test("addresses.json's canonical forms are what trim, toLowerCase and dropping trailing dots give", () => {
  const pairs = addresses as { input: string; canonical: string | null }[];
  expect(pairs.length).toBeGreaterThanOrEqual(12);
  for (const { input, canonical } of pairs) expect(input.trim().toLowerCase().replace(/\.+$/, "") || null, JSON.stringify(input)).toBe(canonical);
});

// Task R6a-5 fix round 2 (EN451): the one shared-host list, src/lib/business-audit/hosts.ts, and its SQL copies private.shared_hosts() and
// private.site_builders(), which outbound_pipeline.test.sql checks against these literals
const sharedHosts = json("tests/fixtures/outreach/shared-hosts.json") as { shared: string[]; builders: string[] };
test("SHARED_HOSTS and SITE_BUILDERS are shared-hosts.json's lists, in order", () => {
  expect(SHARED_HOSTS).toEqual(sharedHosts.shared);
  expect(SITE_BUILDERS).toEqual(sharedHosts.builders);
});

test("the pgTAP file checks private.shared_hosts() and private.site_builders() against the same lists", () => {
  const sql = readFileSync("supabase/tests/outbound_pipeline.test.sql", "utf8");
  const tagged = (tag: string): unknown => JSON.parse(sql.match(new RegExp(`\\$${tag}\\$(.*?)\\$${tag}\\$`, "s"))![1]!);
  expect(tagged("shared_hosts")).toEqual(sharedHosts.shared);
  expect(tagged("site_builders")).toEqual(sharedHosts.builders);
});
