import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Task F2-D (funding F-2 spec §7.4): the deal's current advances and loans, their words, the total with blanks, and the staff's add, edit
// and Mark paid off.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { AdvancesCard } from "@/components/funding/deal/advances-card";
import { markAdvanceOpen, markAdvancePaidOff, removeAdvance, saveAdvance } from "@/lib/actions/advances";
import { ADVANCE_WORDS, advanceLine, type AdvanceRow, owedNow } from "@/lib/funding/advances";
import { fake, textOf } from "../actions/fake-supabase";

const row = (over: Partial<AdvanceRow> = {}): AdvanceRow => ({
  id: 1, lender_name: "Summit Ridge Capital", balance_cents: 1_420_000, original_cents: null, payback_cents: null, payment_cents: 38_900, payment_every: "daily",
  terms_text: null, source: "client", as_of: "2026-10-30", status: "open", paid_off_offer_id: null, ...over,
});

test("§7.4: the card's words, each money figure with its meaning", () => {
  expect(ADVANCE_WORDS).toMatchObject({
    title: "Current advances and loans",
    lead: "What the business owes now. Lenders use this to see how much more it can take.",
    empty: "None listed. If the statements show daily or weekly payments to a lender, add them here.",
    add: "Add an advance", edit: "Edit", paidOff: "Mark paid off", addSuggestion: "Add to the list",
    lender: "Lender", balance: "Balance now", balanceHint: "What is still owed today", original: "Original amount, optional", originalHint: "What they got at the start",
    payback: "Payback amount, optional", paybackHint: "The total they agreed to pay back", payment: "Payment, optional", every: "How often",
    terms: "Terms, in the lender's words (optional)", asOf: "As of",
  });
  expect(ADVANCE_WORDS.paymentHint).not.toBe(""); // G2: a payment says what it is too
});

test("§7.4: a row: the lender, what is still owed and who said so when, the payment", () => {
  expect(advanceLine(row(), "Dana", null)).toBe("Summit Ridge Capital · $14,200 still owed (Dana said, Oct 30, 2026) · $389 a business day");
  // EN918 (M5): lowercase when no first name is on file
  expect(advanceLine(row({ payment_cents: null, payment_every: null }), "", null)).toBe("Summit Ridge Capital · $14,200 still owed (the client said, Oct 30, 2026)");
  // a statements row: no balance yet, so the line says what to do (EN918, M5)
  expect(advanceLine(row({ lender_name: "CEDAR FUNDING", balance_cents: null, payment_cents: 21_000, source: "statements", as_of: "2026-10-28" }), "Dana", null)).toBe(
    "CEDAR FUNDING · add the balance with Edit (from the statements, Oct 28, 2026) · $210 a business day",
  );
  // EN918 (M5): our funding without the lender hub (no lender, no offer)
  expect(advanceLine(row({ lender_name: "Our funding", source: "funded_here", balance_cents: null, payment_cents: null, payment_every: null }), "Dana", null)).toBe(
    "Our funding · add the balance with Edit",
  );
  expect(advanceLine(row({ source: "lender", payment_every: "weekly", payment_cents: 125_050 }), "Dana", null)).toBe(
    "Summit Ridge Capital · $14,200 still owed (the lender's letter, Oct 30, 2026) · $1,250.50 a week",
  );
  expect(advanceLine(row({ lender_name: "Harbor Capital", source: "funded_here", balance_cents: 8_100_000, payment_cents: 60_000, as_of: "2026-11-23" }), "Dana", null)).toBe(
    "Harbor Capital · $81,000 still owed (our funding, Nov 23, 2026) · $600 a business day",
  );
  expect(advanceLine(row({ payment_every: null }), "Dana", null)).toBe("Summit Ridge Capital · $14,200 still owed (Dana said, Oct 30, 2026) · $389 (how often not given)");
  // §7.3 step 4: paid off by our funding, or by hand
  expect(advanceLine(row({ status: "paid_off", as_of: "2026-11-23", paid_off_offer_id: 9 }), "Dana", "Harbor Capital")).toBe("Summit Ridge Capital · Paid off by Harbor Capital's funding, Nov 23, 2026");
  expect(advanceLine(row({ status: "paid_off", as_of: "2026-11-16" }), "Dana", null)).toBe("Summit Ridge Capital · Paid off, Nov 16, 2026");
});

test("§7.4: Owed now: the open balances and about a month in payments; a blank says how many were not given", () => {
  const cedar = row({ id: 2, lender_name: "CEDAR FUNDING", balance_cents: null, payment_cents: 21_000, source: "statements" });
  expect(owedNow([row()])).toBe("Owed now: $14,200 · about $8,169 a month in payments");
  expect(owedNow([row(), cedar])).toBe("Owed now: $14,200 (1 balance not given)");
  expect(owedNow([row(), cedar, row({ id: 3, balance_cents: 500_000, payment_cents: null })])).toBe("Owed now: $19,200 (1 balance not given, 1 payment not given)");
  expect(owedNow([row(), row({ id: 4, balance_cents: null, payment_cents: null }), row({ id: 5, balance_cents: null })])).toBe(
    "Owed now: $14,200 (2 balances not given, 1 payment not given)",
  );
  // a paid-off row owes nothing; weekly is 52/12 a month (monthlyCents)
  expect(owedNow([row(), row({ id: 6, status: "paid_off", balance_cents: 9_999_900 }), row({ id: 7, balance_cents: 100_000, payment_cents: 120_000, payment_every: "weekly" })])).toBe(
    "Owed now: $15,200 · about $13,369 a month in payments",
  );
  expect(owedNow([row({ status: "paid_off" })])).toBe("Owed now: $0");
  // EN918 (M5): a payment given without how often says just that
  expect(owedNow([row({ payment_every: null })])).toBe("Owed now: $14,200 (how often not given)");
  expect(owedNow([row({ payment_every: null }), row({ id: 2, payment_every: null }), row({ id: 3, payment_cents: null })])).toBe(
    "Owed now: $42,600 (1 payment not given, how often not given for 2 payments)",
  );
});

// ---------------------------------------------------------------- the actions

const deal = () => {
  fake.ok("opportunities.select", { client_id: 7, clients: { timezone: "America/New_York" } });
  fake.ok("clients.select", { pack_key: "funding" });
};
const typed = { opportunity_id: 21, lender_name: " Summit Ridge Capital ", balance: "$14,200", original: "", payback: "", payment: "389", payment_every: "daily" as const, terms_text: "", source: "client" as const, as_of: "2026-10-30" };

describe("saveAdvance and markAdvancePaidOff", () => {
  beforeEach(() => fake.reset());

  test("adds a row as typed: dollars as cents, blank as not given", async () => {
    deal();
    fake.ok("funding_advances.insert", [{ id: 5 }]);
    expect(await saveAdvance(typed)).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.one("funding_advances.insert").payload).toEqual({
      client_id: 7, opportunity_id: 21, lender_name: "Summit Ridge Capital", balance_cents: 1_420_000, original_cents: null, payback_cents: null, payment_cents: 38_900,
      payment_every: "daily", terms_text: null, source: "client", as_of: "2026-10-30",
    });
  });

  test("a row needs its lender, a day not after today and, unless it is from the statements, its balance", async () => {
    expect(await saveAdvance({ ...typed, lender_name: " " })).toMatchObject({ ok: false, fieldErrors: { lender_name: "Enter the lender's name" } });
    expect(await saveAdvance({ ...typed, balance: "" })).toMatchObject({ ok: false, fieldErrors: { balance: "Enter what is still owed today" } });
    expect(await saveAdvance({ ...typed, as_of: "" })).toMatchObject({ ok: false, fieldErrors: { as_of: "Enter the day these figures are from" } });
    expect(await saveAdvance({ ...typed, payment_every: "yearly" as never })).toMatchObject({ ok: false, fieldErrors: { payment_every: "Choose how often from the list" } });
    expect(await saveAdvance({ ...typed, source: "funded_here" as never })).toMatchObject({ ok: false, fieldErrors: { source: "Choose where the figures came from" } });
    expect(fake.calls).toEqual([]);
    deal();
    expect(await saveAdvance({ ...typed, as_of: "2099-01-01" })).toMatchObject({ ok: false, fieldErrors: { as_of: "Use today or an earlier day" } });
    expect(fake.all("funding_advances.insert")).toEqual([]);
    // a statements row may wait for its balance
    fake.ok("funding_advances.insert", [{ id: 6 }]);
    expect(await saveAdvance({ ...typed, balance: "", source: "statements" })).toEqual({ ok: true, data: { id: 6 } });
  });

  test("an edit saves the row by id on its deal; our funding's row keeps its source", async () => {
    deal();
    fake.ok("funding_advances.update", [{ id: 5 }]);
    expect(await saveAdvance({ ...typed, source: undefined, id: 5, balance: "" })).toEqual({ ok: true, data: { id: 5 } }); // our funding's row: no source sent
    const update = fake.one("funding_advances.update");
    expect(update.payload).not.toHaveProperty("source");
    expect(update.payload).toMatchObject({ balance_cents: null, lender_name: "Summit Ridge Capital" });
    expect(update.filters).toEqual(expect.arrayContaining([["eq", "id", 5], ["eq", "opportunity_id", 21]]));
    fake.ok("funding_advances.update", []);
    expect(await saveAdvance({ ...typed, id: 99 })).toEqual({ ok: false, error: "Advance not found." });
  });

  test("Mark paid off: the open row turns paid off as of the client's today", async () => {
    fake.ok("funding_advances.select", { client_id: 7, opportunity_id: 21, clients: { timezone: "America/New_York" } });
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("funding_advances.update", [{ id: 5 }]);
    expect(await markAdvancePaidOff({ id: 5 })).toEqual({ ok: true, data: { id: 5 } });
    const update = fake.one("funding_advances.update");
    expect(update.payload).toEqual({ status: "paid_off", as_of: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(update.filters).toEqual(expect.arrayContaining([["eq", "id", 5], ["eq", "status", "open"]]));
    fake.ok("funding_advances.update", []);
    expect(await markAdvancePaidOff({ id: 5 })).toEqual({ ok: false, error: "This advance is already paid off." });
  });

  // EN918 (I1): Still open takes back a Mark paid off done by hand; never one Mark funded made
  test("Still open: a row paid off by hand opens again", async () => {
    fake.ok("funding_advances.select", { client_id: 7 });
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("funding_advances.update", [{ id: 5 }]);
    expect(await markAdvanceOpen({ id: 5 })).toEqual({ ok: true, data: { id: 5 } });
    const update = fake.one("funding_advances.update");
    expect(update.payload).toEqual({ status: "open" });
    expect(update.filters).toEqual(expect.arrayContaining([["eq", "id", 5], ["eq", "status", "paid_off"], ["is", "paid_off_offer_id", null]]));
    fake.ok("funding_advances.update", []);
    expect(await markAdvanceOpen({ id: 5 })).toEqual({ ok: false, error: "Only an advance marked paid off by hand opens again." });
  });

  // F2-F fix round 1 (EN928, M2): Still open on our own funding's row takes its day back to the funded day, so the balance Mark paid off
  // left is not read as one the lender confirmed (renewals read a balance dated after the funded day as the lender's figure); fix round 2
  // (EN929, 1): and its balance back to the payback, so a confirmed $31,590 is not kept under the funded day: the row as Mark funded left it
  test("Still open on our funding's row sets it back to how Mark funded left it: the payback, as of the funded day", async () => {
    fake.ok("funding_advances.select", { client_id: 7, source: "funded_here", opportunity_id: 21, payback_cents: 8_100_000 });
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("opportunities.select", { custom: { funded_on: "2026-08-03" } });
    fake.ok("funding_advances.update", [{ id: 5 }]);
    expect(await markAdvanceOpen({ id: 5 })).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.one("funding_advances.update").payload).toEqual({ status: "open", as_of: "2026-08-03", balance_cents: 8_100_000 });
    // without an offer Mark funded wrote no payback, so no balance either
    fake.ok("funding_advances.select", { client_id: 7, source: "funded_here", opportunity_id: 21, payback_cents: null });
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("opportunities.select", { custom: { funded_on: "2026-08-03" } });
    fake.ok("funding_advances.update", [{ id: 5 }]);
    expect(await markAdvanceOpen({ id: 5 })).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.all("funding_advances.update").at(-1)!.payload).toEqual({ status: "open", as_of: "2026-08-03", balance_cents: null });
  });

  // EN918 (I2): Remove, for a row a person added by mistake; the database's policy says which rows (never the client's, our funding's
  // or one an offer pays off)
  test("Remove deletes a row a person added; any other is refused in words", async () => {
    fake.ok("funding_advances.select", { client_id: 7 });
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("funding_advances.delete", [{ id: 5 }]);
    expect(await removeAdvance({ id: 5 })).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.one("funding_advances.delete").filters).toEqual(expect.arrayContaining([["eq", "id", 5]]));
    fake.ok("funding_advances.delete", []);
    expect(await removeAdvance({ id: 5 })).toEqual({ ok: false, error: "Only an advance a person added, that no offer pays off, can be removed." });
  });

  test("another pack's deal is refused before anything is written", async () => {
    fake.ok("opportunities.select", { client_id: 7, clients: { timezone: "America/New_York" } });
    fake.ok("clients.select", { pack_key: "ai-agency" });
    expect(await saveAdvance(typed)).toEqual({ ok: false, error: "Current advances are for deals of clients on the funding pack." });
    expect(fake.all("funding_advances.insert")).toEqual([]);
  });
});

// ---------------------------------------------------------------- the card

const card = (rows: AdvanceRow[], suggestions: Parameters<typeof AdvancesCard>[0]["suggestions"] = []) =>
  renderToStaticMarkup(createElement(AdvancesCard, { opportunityId: 21, first: "Dana", today: "2026-11-16", rows, paidBy: { 9: "Harbor Capital" }, suggestions, removable: [3] }));

test("§7.4: empty, the card says what to add; Add an advance is there", () => {
  const html = card([]);
  expect(textOf(html)).toContain(ADVANCE_WORDS.title);
  expect(textOf(html)).toContain(ADVANCE_WORDS.lead);
  expect(textOf(html)).toContain(ADVANCE_WORDS.empty);
  expect(textOf(html)).not.toContain("Owed now");
  expect(html).toContain(">Add an advance<");
});

test("§7.4: each row with Edit and, while open, Mark paid off; the total under them; the statements' suggestions with Add to the list", () => {
  const html = card([row(), row({ id: 2, status: "paid_off", as_of: "2026-11-23", paid_off_offer_id: 9 })], [
    { payee: "CEDAR FUNDING", line: "From the statements: CEDAR FUNDING, about $210 a business day since Sep 4, 2026", payment_cents: 21_000, every: "daily", as_of: "2026-10-28" },
  ]);
  const text = textOf(html);
  expect(text).toContain("Summit Ridge Capital · $14,200 still owed (Dana said, Oct 30, 2026) · $389 a business day");
  expect(text).toContain("Summit Ridge Capital · Paid off by Harbor Capital's funding, Nov 23, 2026");
  expect(text).toContain("Owed now: $14,200 · about $8,169 a month in payments");
  expect(text).toContain("From the statements: CEDAR FUNDING, about $210 a business day since Sep 4, 2026");
  expect(html.match(/aria-label="Mark paid off: Summit Ridge Capital"/g)).toHaveLength(1); // only the open row
  expect(html.match(/>Edit</g)).toHaveLength(2);
  expect(html).toContain('aria-label="Add to the list: CEDAR FUNDING"');
});

// EN918 (I1, I2): Still open on a row paid off by hand (never on one Mark funded paid off); Remove on a row a person added
test("Still open and Remove show only where they apply", () => {
  const html = card([
    row(),
    row({ id: 2, lender_name: "Funded Off", status: "paid_off", paid_off_offer_id: 9 }),
    row({ id: 3, lender_name: "Hand Off", status: "paid_off", source: "lender" }),
  ]);
  expect(html.match(/aria-label="Still open: [^"]*"/g)).toEqual(['aria-label="Still open: Hand Off"']);
  expect(html.match(/aria-label="Remove: [^"]*"/g)).toEqual(['aria-label="Remove: Hand Off"']);
});
