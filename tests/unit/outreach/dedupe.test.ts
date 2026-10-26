// Task R6a-5 (spec pipeline step 3, feasibility: the rule the sample showed works): one business per registrable website domain, then per
// phone (its last 10 digits); every record is kept as a source and the richest one leads. Free-mail domains are never a key (22% of
// emailing sites use one).
import { expect, test } from "vitest";
import { dedupe, dedupeKey } from "@/lib/outreach/dedupe";

const rec = (id: number, over: { domain?: string | null; phone_e164?: string | null; website?: string | null; address?: string | null; city?: string | null; postal?: string | null } = {}) => ({
  id, name: `Business ${id}`, domain: null, phone_e164: null, website: null, address: null, city: null, postal: null, ...over,
});

test("dedupeKey prefers the domain and ignores free-mail domains (via isFreeMail)", () => {
  expect(dedupeKey(rec(1, { domain: "www.CoolBreeze-AC.example.", phone_e164: "+18135550101" }))).toBe("domain:coolbreeze-ac.example");
  expect(dedupeKey(rec(2, { domain: "shop.coolbreeze-ac.example" }))).toBe("domain:coolbreeze-ac.example"); // the registrable domain
  expect(dedupeKey(rec(3, { domain: "gmail.com", phone_e164: "+18135550101" }))).toBe("phone:8135550101");
  expect(dedupeKey(rec(4, { domain: "www.yahoo.com" }))).toBe("record:4");
  expect(dedupeKey(rec(5, { phone_e164: "+1 (727) 555-0106" }))).toBe("phone:7275550106");
  expect(dedupeKey(rec(6))).toBe("record:6");
});

test("records sharing a domain or a phone are one business, the richest record first", () => {
  const groups = dedupe([
    rec(1, { domain: "coolbreeze-ac.example" }),
    rec(2, { domain: "www.coolbreeze-ac.example", phone_e164: "+18135550101", website: "https://coolbreeze-ac.example", city: "Tampa" }),
    rec(3, { phone_e164: "+18135550101" }), // no site, same number: the same business
    rec(4, { domain: "gulfairsystems.example", phone_e164: "+18135550102" }),
    rec(5, { domain: "gmail.com", phone_e164: "+18135550102" }), // a free-mail domain joins by its number only
    rec(6, { domain: "gmail.com", phone_e164: "+18135550199" }), // never by gmail.com
    rec(7),
  ]);
  expect(groups.map((g) => g.map((r) => r.id))).toEqual([[2, 1, 3], [4, 5], [6], [7]]);
});

test("a chain of keys joins: a domain to a number to another domain", () => {
  const groups = dedupe([
    rec(1, { domain: "a.example" }),
    rec(2, { domain: "b.example", phone_e164: "+18135550111" }),
    rec(3, { domain: "a.example", phone_e164: "+18135550111" }),
  ]);
  expect(groups.map((g) => g.map((r) => r.id).sort())).toEqual([[1, 2, 3]]);
});
