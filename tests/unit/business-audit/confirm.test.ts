import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { confirmSentences, isVisitorItem, VISITOR_CHECKS, VISITOR_KEYS } from "@/lib/business-audit/confirm";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { claimProblems } from "@/lib/funding/claims";

// Task AU-1 (spec §8.2): a person's 1-minute answer becomes the finding, in fixed words built on the server (carry C186). Yes is a Found,
// No (or "It is not there" on a Found) a gap; the page named is the one looked at, dated the account's day.
const AT = "2026-11-05T03:30:00Z"; // Nov 4 in Chicago, Nov 5 in UTC
const ZONE = "America/Chicago";
const spa = INDUSTRY_AUDITS["med-spa"]!;
const ask = (key: string, found: boolean, page = "https://lumen.example/contact?ref=x#form", pack = spa) => confirmSentences({ key, found, page, at: AT, zone: ZONE, pack });

test("Yes and No on the contact form, as the spec words them", () => {
  expect(ask("no_web_form", true)).toEqual({ sentence: "We found a contact form on your page /contact when we looked on Nov 4, 2026.", twins: [] });
  expect(ask("no_web_form", false)).toEqual({ sentence: "When we looked at your page /contact on Nov 4, 2026, we did not find a contact form.", twins: [] });
});

test("the home page reads as your home page; no query or fragment is ever named", () => {
  expect(ask("no_chat_or_text", true, "https://lumen.example/?utm=1")!.sentence).toBe("We found a way to chat or send a text on your home page when we looked on Nov 4, 2026.");
  for (const found of [true, false]) expect(ask("no_web_form", found)!.sentence).not.toMatch(/ref=|#form|\?/);
});

test("every visitor item has its words, and the pack's offers and signals theirs", () => {
  for (const key of ["no_web_form", "no_online_booking", "no_chat_or_text", "phone_not_on_site", "no_privacy_policy", "no_prices_shown", "no_financing_shown",
    "no_membership_shown", ...Object.values(INDUSTRY_AUDITS).flatMap((b) => b.signals.map((s) => s.key))]) {
    const pack = Object.values(INDUSTRY_AUDITS).find((b) => b.signals.some((s) => s.key === key)) ?? spa;
    for (const found of [true, false]) {
      const out = ask(key, found, "https://lumen.example/a-rather-long-page-name/that-goes-on", pack);
      expect(out, key).not.toBeNull();
      expect(out!.sentence.length, key).toBeLessThanOrEqual(300);
      expect(claimProblems(out!.sentence), out!.sentence).toEqual([]); // no AI, tool or vendor word (TOOL_WORDS)
    }
  }
  expect(ask("no_before_after_gallery", false)!.sentence).toBe("When we looked at your page /contact on Nov 4, 2026, we did not find a before-and-after gallery.");
});

test("a code item or an unknown key has no 1-minute question, so no answer", () => {
  for (const key of ["no_title", "no_description", "not_indexable", "no_local_data", "no_https", "after_hours_not_answered", "no_such_key"]) {
    expect(ask(key, false), key).toBeNull();
  }
  expect(ask("no_before_after_gallery", true, "https://lumen.example/", INDUSTRY_AUDITS.hvac!), "another pack's signal").toBeNull();
  expect(confirmSentences({ key: "no_consult_booking", found: true, page: "https://lumen.example/", at: AT, zone: ZONE, pack: null })).toBeNull();
});

test("an answer on book online carries its twins' sentences: book online's Found, or the twin's own gap words", () => {
  expect(ask("no_online_booking", true, "https://lumen.example/book")).toEqual({
    sentence: "We found a way to book online on your page /book when we looked on Nov 4, 2026.",
    twins: [{ key: "no_consult_booking", sentence: "We found a way to book online on your page /book when we looked on Nov 4, 2026." }],
  });
  expect(ask("no_online_booking", false, "https://lumen.example/")!.twins).toEqual([
    { key: "no_consult_booking", sentence: "When we looked at your home page on Nov 4, 2026, we did not find a way to book a consultation online." },
  ]);
  expect(ask("no_online_booking", false, "https://firm.example/", INDUSTRY_AUDITS["law-firm"]!)!.twins.map((t) => t.key)).toEqual(["no_free_consultation_path"]);
  expect(ask("no_online_booking", true, "https://lumen.example/", INDUSTRY_AUDITS.hvac!)!.twins).toEqual([]); // no twin in the pack
  expect(ask("no_web_form", true)!.twins).toEqual([]); // twins move with book online only
});

test("a very long page path is cut so the sentence fits its 300 characters", () => {
  const out = ask("no_privacy_policy", false, `https://lumen.example/${"x".repeat(400)}`)!;
  expect(out.sentence.length).toBeLessThanOrEqual(300);
  expect(out.sentence).toMatch(/^When we looked at your page \/x+… on Nov 4, 2026, we did not find a privacy policy\.$/);
});

// fix round 1, m11: "It is not there" is offered only on a visitor item. The list is written once in TS, and business_audit_finding_confirm
// holds the same two lists (the migration's literal), so the action and the definer never disagree.
test("the visitor items are the definer's: the booking, offers and industry checks, the phone number and the privacy policy", () => {
  expect([...VISITOR_CHECKS]).toEqual(["booking", "offers", "industry"]);
  expect([...VISITOR_KEYS]).toEqual(["phone_not_on_site", "no_privacy_policy"]);
  const sql = readFileSync("supabase/migrations/20261106200535_business_audit_three_states.sql", "utf8");
  const found = sql.match(/v_f\.check_key in \(([^)]*)\) or v_f\.key in \(([^)]*)\)/);
  expect(found, "the definer's visitor rule").not.toBeNull();
  const list = (text: string) => text.split(",").map((t) => t.trim().replace(/^'|'$/g, ""));
  expect(list(found![1]!)).toEqual([...VISITOR_CHECKS]);
  expect(list(found![2]!)).toEqual([...VISITOR_KEYS]);
  expect([isVisitorItem("booking", "no_web_form"), isVisitorItem("search", "phone_not_on_site"), isVisitorItem("search", "no_title"), isVisitorItem("basics", "no_https")])
    .toEqual([true, true, false, false]);
});
