import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { hqPaidDown, type PaidDown, paidDownBp, paidDownLine, pointLine, RENEWAL_WORDS, renewalStep } from "@/lib/funding/renewals";
import { RENEWAL_CHECK_HINT } from "@/lib/funding/lenders";
import paidDownFixture from "../../fixtures/funding/paid-down.json";

// Task F2-F (funding F-2 spec §10, G3): renewals at a fixed 50% paid down. paidDownBp and its SQL twin private.paid_down_bp read one fixture;
// the pgTAP file holds its literal. The counting of payments stays in SQL (G4); these are the words the Funded block and HQ show.

test("F2-F: paidDownBp is paid × 10000 over the payback, half up, as paid-down.json pins it", () => {
  for (const c of paidDownFixture) expect(paidDownBp(c.paid_cents, c.payback_cents), JSON.stringify(c)).toBe(c.paid_bp);
  expect(paidDownBp(-1, 100)).toBeNull(); // never below nothing paid
});

test("F2-F: the pgTAP file's paid-down literal is the fixture", () => {
  const sql = readFileSync("supabase/tests/funding_f2_renewals.test.sql", "utf8").replace(/\r\n/g, "\n");
  const block = sql.match(/-- the paid-down bp\n([\s\S]*?)\) v \(paid, payback, bp\)/);
  expect(block).not.toBeNull();
  const value = (t: string) => (t === "null" ? null : Number(t));
  const rows = [...block![1]!.matchAll(/\((\w+), (\w+), (\w+)\)/g)].map((m) => ({ paid_cents: value(m[1]!), payback_cents: value(m[2]!), paid_bp: value(m[3]!) }));
  expect(rows).toEqual(paidDownFixture);
});

const BASE: PaidDown = { basis: "estimate", paid_bp: 3407, paid_cents: 2_760_000, payback_cents: 8_100_000, balance_cents: 8_100_000, as_of: "2026-11-23", lender: "Harbor" };
const CONFIRMED: PaidDown = { ...BASE, basis: "confirmed", paid_bp: 6100, paid_cents: 4_941_000, balance_cents: 3_159_000, as_of: "2027-03-02" };

test("F2-F: the Funded block's paid-down line (§10.4): the estimate labelled as one, the lender's figure with its day, or why there is none", () => {
  expect(paidDownLine(BASE, "Harbor")).toBe("About 34% paid down · an estimate from the offer's payments, not the lender's figure.");
  expect(paidDownLine(CONFIRMED, "Harbor")).toBe("61% paid down · Harbor confirmed a $31,590 balance on Mar 2, 2027.");
  expect(paidDownLine({ ...CONFIRMED, paid_bp: null, payback_cents: null }, "Harbor")).toBe("Harbor confirmed a $31,590 balance on Mar 2, 2027.");
  expect(paidDownLine({ ...BASE, basis: null }, "Harbor")).toBe("Cannot estimate: the offer has no payment and how often. Ask Harbor for the balance.");
  expect(paidDownLine(null, "Harbor")).toBe("Cannot estimate: the offer has no payment and how often. Ask Harbor for the balance.");
  expect(paidDownLine({ ...BASE, basis: "paid_off", paid_bp: 10_000, as_of: "2027-05-03" }, "Harbor")).toBe("Paid off, May 3, 2027.");
  // shown rounded down: never "50%" before the point is reached (G3 tests the point on integers)
  expect(paidDownLine({ ...BASE, paid_bp: 4999 }, "Harbor")).toBe("About 49% paid down · an estimate from the offer's payments, not the lender's figure.");
  expect(pointLine("2027-03-04")).toBe("Lenders often look at a renewal at 50% paid down. Renewal check: Mar 4, 2027.");
  expect(pointLine(null)).toBe("Lenders often look at a renewal at 50% paid down.");
});

test("F2-F: HQ's row (§10.2): about N% paid down (estimate), or N% paid down (Harbor confirmed Mar 2)", () => {
  expect(hqPaidDown({ paid_bp: 3407, basis: "estimate", confirmed_on: null, lender: "Harbor" })).toBe("about 34% paid down (estimate)");
  expect(hqPaidDown({ paid_bp: 6100, basis: "confirmed", confirmed_on: "2027-03-02", lender: "Harbor" })).toBe("61% paid down (Harbor confirmed Mar 2, 2027)");
  expect(hqPaidDown({ paid_bp: 6100, basis: "confirmed", confirmed_on: "2027-03-02", lender: null })).toBe("61% paid down (the lender confirmed Mar 2, 2027)");
  expect(hqPaidDown({ paid_bp: null, basis: null, confirmed_on: null, lender: "Harbor" })).toBeNull();
});

const STEP = { paid: CONFIRMED, due: true, renewal: null, checkOn: "2027-03-04", first: "Dana", lender: "Harbor", business: true, email: "ok" as const, today: "2027-03-03" };

test("F2-F: the next step (G1): email once due, else confirm the balance; the reason the email is hidden; the renewal once started", () => {
  expect(renewalStep(STEP)).toEqual({ primary: "email", next: "Email Dana about a renewal next.", why: null });
  expect(renewalStep({ ...STEP, email: "no_consent" })).toEqual({ primary: "start", next: "Call Dana about a renewal next.", why: "Dana has not agreed to emails about other funding. Call instead." });
  expect(renewalStep({ ...STEP, email: "no_address" })).toEqual({ primary: "start", next: "Call Dana about a renewal next.", why: "Dana has no email address. Call instead." });
  expect(renewalStep({ ...STEP, email: "demo" }).why).toBe("Typed demo: no calls or messages");
  expect(renewalStep({ ...STEP, due: false, paid: BASE })).toEqual({ primary: "confirm", next: "Renewal check Mar 4, 2027: confirm the balance with Harbor first.", why: "Confirm the balance with Harbor first." });
  // a balance confirmed in the last 30 days under 50%: wait; one older than 30 days: confirm again
  expect(renewalStep({ ...STEP, due: false, paid: { ...CONFIRMED, paid_bp: 4000 } }).why).toBe("Harbor's confirmed balance is under 50% paid down. Email about a renewal once it reaches 50%.");
  expect(renewalStep({ ...STEP, due: false, paid: { ...CONFIRMED, paid_bp: 4000 }, today: "2027-04-02" }).why).toBe("Confirm the balance with Harbor first.");
  expect(renewalStep({ ...STEP, renewal: { id: 9, name: "Renewal: Acme" } })).toEqual({ primary: "open", next: "Renewal started as a new deal.", why: null });
  // personal funding: no renewal email and no renewal deal (G5), only the balance
  expect(renewalStep({ ...STEP, business: false })).toEqual({ primary: "confirm", next: null, why: null });
  // the headline says the balance step only once the check is within HQ's 30 days (none without a check day); the block always shows why
  expect(renewalStep({ ...STEP, due: false, checkOn: null, paid: BASE })).toEqual({ primary: "confirm", next: null, why: "Confirm the balance with Harbor first." });
  expect(renewalStep({ ...STEP, due: false, paid: BASE, today: "2027-02-01" }).next).toBeNull();
  expect(renewalStep({ ...STEP, due: false, paid: BASE, today: "2027-02-02" }).next).toBe("Renewal check Mar 4, 2027: confirm the balance with Harbor first.");
});

test("F2-F: every word passes the claims check (G6), and F2-3's hint now says when the agreement's days are used (§13)", () => {
  expect(RENEWAL_WORDS).toMatchObject({
    title: "Paid down",
    confirm: "Confirm the balance",
    asOf: "As of",
    hint: "Ask the lender before you contact the client.",
    start: "Start the renewal",
  });
  expect(RENEWAL_WORDS.balance("Harbor")).toBe("Balance Harbor gave you");
  expect(RENEWAL_WORDS.email("Dana")).toBe("Email Dana about a renewal");
  // the balance task Mark funded writes (the newest deal_mark_funded's format string)
  const sql = readFileSync("supabase/migrations/20261118060000_funding_f2_f_renewals.sql", "utf8");
  expect(sql).toContain("format('Ask %s for %s''s balance', v_lender_name, private.funding_deal_business(v_client_id, p_opportunity_id))");
  const task = "Ask Harbor for Acme Bakery LLC's balance";
  const steps = [renewalStep(STEP), renewalStep({ ...STEP, due: false, paid: BASE }), renewalStep({ ...STEP, due: false, paid: { ...CONFIRMED, paid_bp: 4000 } }), renewalStep({ ...STEP, email: "no_consent" })];
  for (const words of [RENEWAL_WORDS.hint, RENEWAL_WORDS.confirm, RENEWAL_WORDS.start, paidDownLine(BASE, "Harbor"), paidDownLine(CONFIRMED, "Harbor"), pointLine("2027-03-04"), task,
    ...steps.flatMap((s) => [s.next ?? "", s.why ?? ""])]) {
    expect(claimProblems(words), words).toEqual([]);
  }
  expect(RENEWAL_CHECK_HINT).toBe("Used only when the funded offer has no payment schedule. It is not this agreement's own renewal.");
});
