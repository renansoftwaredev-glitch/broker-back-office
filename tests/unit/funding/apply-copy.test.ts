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

// C577 (Task F2-C2): F2-C1 moved these words here, so LINK_COPY no longer holds them
test("C577: the six words F2-C1 moved to APPLY_COPY are gone from LINK_COPY", async () => {
  const { LINK_COPY } = await import("@/lib/funding/link-copy");
  for (const key of ["applyStepStatements", "applyHintBusiness", "applyHintStatements", "businessLead", "statementsLead", "chooseAdvances"]) {
    expect(Object.hasOwn(LINK_COPY, key), key).toBe(false);
  }
});

// Task F2-C2 (funding F-2 spec §6.4, §6.5): an owner's page in the spec's words: the lead, then three stops
test("F2-C2: the owner's page says who it is for and its three stops", async () => {
  const { LINK_COPY } = await import("@/lib/funding/link-copy");
  expect(LINK_COPY.ownerLead).toBe("You are listed as an owner on this application. Add your details and a photo of your ID, then read it and sign.");
  // EN908 (M5): who listed them, on which business's application
  expect(LINK_COPY.ownerLeadNamed).toBe("{applicant} listed you as an owner on {business}'s application. Add your details and a photo of your ID, then read it and sign.");
  expect([LINK_COPY.ownerStepDetails, LINK_COPY.ownerStepNumbers, LINK_COPY.ownerStepSign]).toEqual(["Your details", "Your identity numbers (secure)", "Review and sign"]);
});
