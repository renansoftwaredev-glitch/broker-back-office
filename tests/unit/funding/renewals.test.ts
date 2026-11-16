import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { hqPaidDown, type PaidDown, paidDownBp, paidDownLine, pointLine, RENEWAL_WORDS, renewalHeadline, renewalStep } from "@/lib/funding/renewals";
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

const BASE: PaidDown = { basis: "estimate", paid_bp: 3407, paid_pct: 34, paid_cents: 2_760_000, payback_cents: 8_100_000, balance_cents: 8_100_000, as_of: "2026-11-23", lender: "Harbor" };
const CONFIRMED: PaidDown = { ...BASE, basis: "confirmed", paid_bp: 6100, paid_pct: 61, paid_cents: 4_941_000, balance_cents: 3_159_000, as_of: "2027-03-02" };

test("F2-F: the Funded block's paid-down line (§10.4): the estimate labelled as one, the lender's figure with its day, or why there is none", () => {
  expect(paidDownLine(BASE, "Harbor")).toBe("About 34% paid down · an estimate from the offer's payments, not the lender's figure.");
  expect(paidDownLine(CONFIRMED, "Harbor")).toBe("61% paid down · Harbor confirmed a $31,590 balance on Mar 2, 2027.");
  expect(paidDownLine({ ...CONFIRMED, paid_bp: null, paid_pct: null, payback_cents: null }, "Harbor")).toBe("Harbor confirmed a $31,590 balance on Mar 2, 2027.");
  // fix round 2 (EN929): with no funded submission the lender is "the lender", in capitals where it starts what is said
  expect(paidDownLine({ ...CONFIRMED, paid_bp: null, paid_pct: null, payback_cents: null }, "the lender")).toBe("The lender confirmed a $31,590 balance on Mar 2, 2027.");
  expect(paidDownLine(CONFIRMED, "the lender")).toBe("61% paid down · The lender confirmed a $31,590 balance on Mar 2, 2027.");
  expect(paidDownLine({ ...BASE, basis: null }, "Harbor")).toBe("Cannot estimate: the offer has no payment and how often. Ask Harbor for the balance.");
  expect(paidDownLine({ ...BASE, basis: "paid_off", paid_bp: 10_000, paid_pct: 100, as_of: "2027-05-03" }, "Harbor")).toBe("Paid off, May 3, 2027.");
  // fix round 1 (I1, M9): no payback on our funding's row (no offer, or no lender hub); no row of ours at all
  expect(paidDownLine({ ...BASE, basis: null, paid_bp: null, paid_pct: null, paid_cents: null, payback_cents: null, balance_cents: null }, "Harbor")).toBe("Cannot estimate: our funding's row has no payback.");
  expect(paidDownLine({ ...BASE, basis: null, payback_cents: 0 }, "Harbor")).toBe("Cannot estimate: our funding's row has no payback.");
  expect(paidDownLine(null, "Harbor")).toBe("There is no record of our funding's payments on this file.");
  // M3: the whole percent the database works out from the integers (49.996% is 49, though its bp rounds half up to 5000)
  expect(paidDownLine({ ...BASE, paid_bp: 5000, paid_pct: 49 }, "Harbor")).toBe("About 49% paid down · an estimate from the offer's payments, not the lender's figure.");
  expect(pointLine("2027-03-04")).toBe("Lenders often look at a renewal at 50% paid down. Renewal check: Mar 4, 2027.");
  expect(pointLine(null)).toBe("Lenders often look at a renewal at 50% paid down.");
});

test("F2-F: HQ's row (§10.2): about N% paid down (estimate), or N% paid down (Harbor confirmed Mar 2)", () => {
  expect(hqPaidDown({ paid_pct: 34, basis: "estimate", confirmed_on: null, lender: "Harbor" })).toBe("about 34% paid down (estimate)");
  expect(hqPaidDown({ paid_pct: 61, basis: "confirmed", confirmed_on: "2027-03-02", lender: "Harbor" })).toBe("61% paid down (Harbor confirmed Mar 2, 2027)");
  expect(hqPaidDown({ paid_pct: 61, basis: "confirmed", confirmed_on: "2027-03-02", lender: null })).toBe("61% paid down (the lender confirmed Mar 2, 2027)");
  expect(hqPaidDown({ paid_pct: 49, basis: "estimate", confirmed_on: null, lender: "Harbor" })).toBe("about 49% paid down (estimate)");
  expect(hqPaidDown({ paid_pct: null, basis: null, confirmed_on: null, lender: "Harbor" })).toBeNull();
});

const STEP = { paid: CONFIRMED, due: true, renewal: null, checkOn: "2027-03-04", first: "Dana", lender: "Harbor", business: true, hub: true, email: "ok" as const, today: "2027-03-03" };

test("F2-F: the next step (G1): email once due, else confirm the balance; the reason the email is hidden; the renewal once started", () => {
  expect(renewalStep(STEP)).toEqual({ primary: "email", next: "Email Dana about a renewal next.", act: true, why: null });
  expect(renewalStep({ ...STEP, email: "no_consent" })).toEqual({ primary: "start", next: "Call Dana about a renewal next.", act: true, why: "Dana has not agreed to emails about other funding. Call instead." });
  expect(renewalStep({ ...STEP, email: "no_address" })).toEqual({ primary: "start", next: "Call Dana about a renewal next.", act: true, why: "Dana has no email address. Call instead." });
  expect(renewalStep({ ...STEP, email: "demo" }).why).toBe("Typed demo: no calls or messages");
  expect(renewalStep({ ...STEP, due: false, paid: BASE })).toEqual({ primary: "confirm", next: "Renewal check Mar 4, 2027: confirm the balance with Harbor first.", act: true, why: "Confirm the balance with Harbor first." });
  // a balance confirmed in the last 30 days under 50%: wait; one older than 30 days, or dated after today (M5): confirm again
  expect(renewalStep({ ...STEP, due: false, paid: { ...CONFIRMED, paid_pct: 40 } }).why).toBe("Harbor's confirmed balance is under 50% paid down. Email about a renewal once it reaches 50%.");
  expect(renewalStep({ ...STEP, due: false, paid: { ...CONFIRMED, paid_pct: 40, as_of: "2027-02-01" } }).why).toBe("Harbor's confirmed balance is under 50% paid down. Email about a renewal once it reaches 50%.");
  expect(renewalStep({ ...STEP, due: false, paid: { ...CONFIRMED, paid_pct: 40, as_of: "2027-01-31" } }).why).toBe("Confirm the balance with Harbor first.");
  expect(renewalStep({ ...STEP, lender: "the lender", due: false, paid: { ...CONFIRMED, paid_pct: 40 } }).why).toBe("The lender's confirmed balance is under 50% paid down. Email about a renewal once it reaches 50%.");
  expect(renewalStep({ ...STEP, due: false, paid: { ...CONFIRMED, paid_pct: 40, as_of: "2027-03-04" } }).why).toBe("Confirm the balance with Harbor first.");
  expect(renewalStep({ ...STEP, renewal: { id: 9, name: "Renewal: Acme" } })).toEqual({ primary: "open", next: "Renewal started as a new deal.", act: true, why: null });
  // personal funding: no renewal email and no renewal deal (G5), only the balance; the headline names the check day, with no action
  expect(renewalStep({ ...STEP, business: false })).toEqual({ primary: "confirm", next: "Renewal check Mar 4, 2027.", act: false, why: null });
  // M8: outside HQ's 30 days the headline names the check day, with no action; without a check day, nothing
  expect(renewalStep({ ...STEP, due: false, checkOn: null, paid: BASE })).toEqual({ primary: "confirm", next: null, act: false, why: "Confirm the balance with Harbor first." });
  expect(renewalStep({ ...STEP, due: false, paid: BASE, today: "2027-02-01" })).toEqual({ primary: "confirm", next: "Renewal check Mar 4, 2027.", act: false, why: "Confirm the balance with Harbor first." });
  expect(renewalStep({ ...STEP, due: false, paid: BASE, today: "2027-02-02" }).next).toBe("Renewal check Mar 4, 2027: confirm the balance with Harbor first.");
  // I1: without the lender hub, only Start the renewal and no email words; with it and no payback, where to add the payback
  expect(renewalStep({ ...STEP, hub: false, due: false, paid: { ...BASE, basis: null, payback_cents: null } })).toEqual({ primary: "start", next: "Renewal check Mar 4, 2027.", act: false, why: null });
  expect(renewalStep({ ...STEP, due: false, paid: { ...BASE, basis: null, payback_cents: null } })).toEqual({
    primary: "confirm", next: "Renewal check Mar 4, 2027.", act: false, why: "Add the payback to our funding's row under Current advances to see how far it is paid down.",
  });
  // M9: no row of ours: Start the renewal only
  expect(renewalStep({ ...STEP, due: false, paid: null, checkOn: null })).toEqual({ primary: "start", next: null, act: false, why: null });
});

test("F2-F: the headline's action (M6, M7): call when the email cannot go and there is a phone; the renewal deal itself once started; none outside the 30 days", () => {
  const head = (over: Partial<Parameters<typeof renewalStep>[0]>, phone: string | null = "(407) 555-0186") => renewalHeadline(renewalStep({ ...STEP, ...over }), "Dana", phone);
  expect(head({})).toEqual({ next: "Email Dana about a renewal next.", action: { key: "renewal", label: "Email Dana about a renewal" } });
  expect(head({ email: "no_consent" })).toEqual({ next: "Call Dana about a renewal next.", action: { key: "call", label: "Call Dana · (407) 555-0186" } });
  // fix round 2 (EN929): with no phone to call, the words say what the button does
  expect(head({ email: "no_consent" }, null)).toEqual({ next: "Start the renewal once Dana says yes.", action: { key: "renewal", label: "Start the renewal" } });
  expect(head({ due: false, paid: BASE })).toEqual({ next: "Renewal check Mar 4, 2027: confirm the balance with Harbor first.", action: { key: "renewal", label: "Confirm the balance" } });
  expect(head({ renewal: { id: 9, name: "Renewal: Acme" } })).toEqual({ next: "Renewal started as a new deal.", action: { key: "renewal_deal", label: "Open the renewal" } });
  expect(head({ due: false, paid: BASE, today: "2027-02-01" })).toEqual({ next: "Renewal check Mar 4, 2027.", action: null });
  expect(head({ due: false, paid: null, checkOn: null })).toBeNull();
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
  const steps = [renewalStep(STEP), renewalStep({ ...STEP, due: false, paid: BASE }), renewalStep({ ...STEP, due: false, paid: { ...CONFIRMED, paid_pct: 40 } }), renewalStep({ ...STEP, email: "no_consent" }),
    renewalStep({ ...STEP, due: false, paid: { ...BASE, basis: null, payback_cents: null } })];
  for (const words of [RENEWAL_WORDS.hint, RENEWAL_WORDS.confirm, RENEWAL_WORDS.start, paidDownLine(BASE, "Harbor"), paidDownLine(CONFIRMED, "Harbor"), pointLine("2027-03-04"), paidDownLine(null, "Harbor"), paidDownLine({ ...BASE, basis: null, payback_cents: null }, "Harbor"), task,
    ...steps.flatMap((s) => [s.next ?? "", s.why ?? ""])]) {
    expect(claimProblems(words), words).toEqual([]);
  }
  expect(RENEWAL_CHECK_HINT).toBe("Used only when the funded offer has no payment schedule. It is not this agreement's own renewal.");
});
