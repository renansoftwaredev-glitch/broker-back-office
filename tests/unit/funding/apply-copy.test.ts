// Task F2-C1 (funding F-2 spec §3 G6, §6.2, §6.5): the online application's new words pass the claims check, and the two groups of step 2
// each carry the spec's lead.
import { expect, test } from "vitest";
import { APPLY_COPY } from "@/lib/funding/apply-copy";
import { claimProblems } from "@/lib/funding/claims";

test("every new word passes the claims check: no tool or vendor name, no promised approval, rate or speed", () => {
  for (const [key, words] of Object.entries(APPLY_COPY)) expect(claimProblems(words), key).toEqual([]);
});

test("the spec's words: the groups, their lead, step 4's name, the optional questions say so", () => {
  expect([APPLY_COPY.groupWhere, APPLY_COPY.groupMoney, APPLY_COPY.groupLead]).toEqual(["Where the business is", "Money and place of business", "Lenders ask these first."]);
  expect(APPLY_COPY.stepStatements).toBe("Statements and your details");
  for (const words of [APPLY_COPY.locationPhone, APPLY_COPY.website, APPLY_COPY.cardSales, APPLY_COPY.placePayment, APPLY_COPY.landlord, APPLY_COPY.homePhone]) {
    expect(words).toMatch(/\(optional\)$/);
  }
});
