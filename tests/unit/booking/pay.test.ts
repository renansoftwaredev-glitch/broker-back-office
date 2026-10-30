// Task R5d-1 (D19): paid bookings' math and words. The deposit (a fixed amount or a percent of the price, under the state's cap: the
// database's private.booking_deposit_cents, held equal by tests/integration/booking-pay.test.ts), the booker's words before and after paying,
// the team's words on the Calendar, and the pay page's signed link.
import { afterEach, expect, test, vi } from "vitest";
import { payToken, readPayToken } from "@/lib/booking/links";
import { bookingPayWords, PAY_WORDS, payNowWords, refundMessage, refundRule } from "@/lib/booking/words";
import { CALENDAR_WORDS, depositDueWords } from "@/lib/calendars/words";
import { claimProblems } from "@/lib/funding/claims";
import { bookingDepositCents, capWords } from "@/lib/payments/deposit-caps";

afterEach(() => vi.unstubAllEnvs());

test("the deposit: a fixed amount or a percent of the price, under the state's cap", () => {
  expect(bookingDepositCents(10_000, null, 2500, "TX")).toBe(2500);
  expect(bookingDepositCents(1, null, 5000, "TX")).toBe(1); // no cap: half up
  expect(bookingDepositCents(999, null, 2500, "TX")).toBe(250);
  expect(bookingDepositCents(10_000, null, 5000, "MD")).toBe(3333);
  expect(bookingDepositCents(10_000, null, 5000, "PA")).toBe(3333);
  expect(bookingDepositCents(10_000, null, 5000, "CA")).toBe(1000);
  expect(bookingDepositCents(2_000_000, null, 5000, "CA")).toBe(100_000);
  expect(bookingDepositCents(10_000, null, 5000, null)).toBe(1000); // no state: the strictest cap
  expect(bookingDepositCents(10_000, null, 500, "CA")).toBe(500);
  expect(bookingDepositCents(10_000, 4000, null, "TX")).toBe(4000);
  expect(bookingDepositCents(10_000, 4000, null, "CA")).toBe(1000);
  expect(bookingDepositCents(10_000, 4000, null, "MD")).toBe(3333);
  expect(bookingDepositCents(10_000, null, 10_000, "TX")).toBe(10_000); // the full price
  expect(bookingDepositCents(10_000, null, null, "TX")).toBe(0);
  expect(bookingDepositCents(null, 4000, null, "TX")).toBe(0);
  // EN505 (2): Florida sets no cap (Fla. Stat. 489.126(2) sets permit and start deadlines above 10%, not a cap: lawyer packet)
  expect(bookingDepositCents(5000, 2500, null, "FL")).toBe(2500);
  expect(bookingDepositCents(5000, null, 5000, "FL")).toBe(2500);
});

test("Settings shows the deposit actually charged, after the state's cap (EN505 (2)): never a silent cut", () => {
  expect(capWords("CA")).toBe("California's limit");
  expect(capWords("MD")).toBe("Maryland's limit");
  expect(capWords("FL")).toBeNull();
  expect(capWords(null)).toBe("California's limit");
  expect(depositDueWords(5000, 2500, null, "FL")).toBe("$25 due at booking");
  expect(depositDueWords(5000, 2500, null, "CA")).toBe("$5 due at booking (California's limit)");
  expect(depositDueWords(10_000, null, 2500, "MD")).toBe("$25 due at booking");
  expect(depositDueWords(10_000, null, 5000, "MD")).toBe("$33.33 due at booking (Maryland's limit)");
  expect(depositDueWords(null, 2500, null, "FL")).toBeNull();
  expect(CALENDAR_WORDS.depositNoState).toBe("First enter the state your business works in on Settings, Payments: its limit decides the deposit.");
});

test("what the booker reads before paying: due now, the rest after the visit, and the cancel rule", () => {
  expect(payNowWords(10_000, 2500)).toBe("$25 due now to hold your time. The other $75 after your visit.");
  expect(payNowWords(10_050, 2525)).toBe("$25.25 due now to hold your time. The other $75.25 after your visit.");
  expect(payNowWords(10_000, 10_000)).toBe("$100 due now to hold your time (the full price).");
  // EN505 (1): the business's cancel always refunds; only a missed visit keeps it
  expect(refundRule(24)).toBe("Cancel at least 24 hours before for a full refund of the deposit. If the business cancels, it is refunded in full. A missed visit keeps it.");
  expect(refundRule(72)).toBe("Cancel at least 3 days before for a full refund of the deposit. If the business cancels, it is refunded in full. A missed visit keeps it.");
  expect(refundRule(0)).toBe("Cancel any time before it starts for a full refund of the deposit. If the business cancels, it is refunded in full. A missed visit keeps it.");
});

test("the team's words for a paid booking", () => {
  const zone = "America/Chicago";
  const row = { state: "pending", held: true, hold_until: "2026-11-02T15:42:00Z", deposit_cents: 2500, balance_cents: 7500, refund_code: null };
  expect(bookingPayWords(row, null, zone)).toEqual({ chip: "Pending payment", text: "Pending payment: $25.00 deposit, held until 9:42 AM" });
  expect(bookingPayWords({ ...row, held: false, hold_until: null }, null, zone)).toEqual({ chip: "Pending payment", text: "Pending payment: $25.00 deposit asked for" });
  expect(bookingPayWords({ ...row, state: "paid" }, null, zone)).toEqual({ chip: "Deposit paid", text: "Deposit paid: $25.00. Balance $75.00 after the visit" });
  expect(bookingPayWords({ ...row, state: "paid", balance_cents: 0 }, null, zone)).toEqual({ chip: "Paid", text: "Paid in full: $25.00" });
  expect(bookingPayWords({ ...row, state: "paid" }, "open", zone)).toEqual({ chip: "Balance invoiced", text: "Deposit paid: $25.00. Balance invoiced: $75.00" });
  expect(bookingPayWords({ ...row, state: "paid" }, "paid", zone)).toEqual({ chip: "Balance paid", text: "Deposit paid: $25.00. Balance paid: $75.00" });
  expect(bookingPayWords({ ...row, state: "expired" }, null, zone)).toEqual({ chip: "Payment not received", text: "Payment not received in time, so the time was released" });
  expect(bookingPayWords({ ...row, state: "void" }, null, zone)).toEqual({ chip: null, text: "Cancelled before the deposit was paid" });
  expect(bookingPayWords({ ...row, state: "refund_due" }, null, zone)).toEqual({ chip: "Refund on its way", text: "Deposit refund on its way: $25.00" });
  expect(bookingPayWords({ ...row, state: "refund_due", refund_code: "ANET_NOT_REFUNDABLE" }, null, zone)).toEqual({
    chip: "Refund failed",
    text: "The deposit was not refunded. Refund $25.00 in your payment provider",
  });
  expect(bookingPayWords({ ...row, state: "refunded" }, null, zone)).toEqual({ chip: "Deposit refunded", text: "Deposit refunded: $25.00" });
  expect(bookingPayWords({ ...row, state: "kept" }, null, zone)).toEqual({ chip: "Deposit kept", text: "Deposit kept: $25.00 (cancelled late)" });
});

test("back from the payment page after the time was released: honest words, never \"nothing charged\" while a payment can be on its way (I3)", () => {
  const all = Object.values(PAY_WORDS).filter((w): w is string => typeof w === "string");
  expect(all.filter((w) => /Nothing was charged/.test(w))).toEqual([]);
  expect(PAY_WORDS.expiredText).toBe(
    "The deposit did not arrive within 30 minutes, so the time was released. If you paid in the last few minutes, wait for our email: we book the time again if it is still free, or refund you in full.",
  );
  expect(PAY_WORDS.backTitle).toBe("Checking your payment");
  expect(PAY_WORDS.backText).toBe(
    "If you paid, your payment may still be on its way. We will confirm your booking if the time is still free, or refund you in full, and tell you by email. Please do not pay again.",
  );
  expect(PAY_WORDS.backLate).toBe("We have not received a payment yet. If you paid, we will confirm your booking or refund you in full, and tell you by email. Please do not pay again.");
  expect(PAY_WORDS.voidText).toBe("Nothing more is due. If you paid, it is refunded in full.");
});

test("the booker's refund words say only what is true of each refund (M4, EN505 (5))", () => {
  const when = "Monday, November 9, 9:00 AM (Central Time)";
  expect(refundMessage("late", "Repair", when, "sms").body).toBe(
    `{{business.name}}: your payment for Repair on ${when} came after the time was released, so we did not book it again and refunded it in full.`,
  );
  expect(refundMessage("cancelled", "Repair", when, "sms").body).toBe(`{{business.name}}: your booking for Repair on ${when} is cancelled, and we refunded your deposit in full.`);
  expect(refundMessage("extra", "Repair", when, "sms").body).toBe(
    `{{business.name}}: you paid the deposit for Repair on ${when} twice, so we refunded the second payment in full. Your booking stands.`,
  );
  expect(refundMessage("late", "Repair", when, "email")).toEqual({
    subject: "Your refund from {{business.name}}",
    body: `Hello,\n\nYour payment for Repair on ${when} came after the time was released, so we did not book it again and refunded it in full.\n\nTo book another time, reply to this email or call us.\n\n{{business.name}}`,
  });
  for (const reason of ["late", "cancelled", "extra"] as const)
    for (const channel of ["sms", "email"] as const) {
      const { body } = refundMessage(reason, "Repair", when, channel);
      expect(body).not.toMatch(/someone else has booked/);
      expect(claimProblems(body), body).toEqual([]);
    }
});

test("every pay word passes claimProblems and names no tool or AI", () => {
  const words = [
    ...Object.values(PAY_WORDS).map((w) => (typeof w === "function" ? (w as (...a: string[]) => string)("Northside Heating & Air", "$25", "9:42 AM") : w)),
    payNowWords(10_000, 2500),
    payNowWords(10_000, 10_000),
    refundRule(24),
    refundRule(0),
  ];
  for (const w of words) {
    expect(claimProblems(w), w).toEqual([]);
    expect(w, w).not.toMatch(/\b(AI|GoHighLevel|GHL|Trifecta|Twilio|Google|Stripe|Authorize)\b/);
  }
});

test("the pay page's link: signed ids, read back only when genuine", () => {
  vi.stubEnv("LINK_TOKEN_SECRET", "x".repeat(32));
  const token = payToken(12, 345);
  expect(token).toMatch(/^[A-Za-z0-9_-]{1,40}\.[A-Za-z0-9_-]{43}$/);
  expect(readPayToken(token)).toEqual({ clientId: 12, appointmentId: 345 });
  expect(readPayToken(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`)).toBeNull();
  expect(readPayToken(`${Buffer.from("13.345").toString("base64url")}.${token.split(".")[1]}`)).toBeNull(); // another client's ids
  expect(readPayToken("not-a-token")).toBeNull();
  vi.stubEnv("LINK_TOKEN_SECRET", "y".repeat(32));
  expect(readPayToken(token)).toBeNull(); // another secret
  vi.stubEnv("LINK_TOKEN_SECRET", "short");
  expect(() => payToken(12, 345)).toThrow("LINK_SECRET_MISSING");
  expect(readPayToken(token)).toBeNull();
});
