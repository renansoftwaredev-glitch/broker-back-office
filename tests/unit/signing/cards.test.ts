import { expect, test } from "vitest";
import { cardDeadline, cardFilters, type CardSigner, nextStep } from "@/lib/signing/state";

// Task ES-2b (item 4): the Documents cards' next step in plain words, their deadline, and the filters read from the address.
const signer = (position: number, status: string, extra: Partial<CardSigner> = {}): CardSigner => ({
  position, signing_group: position, role: "Owner", name: ["Ann Lee", "Bo Two", "Cy Three"][position - 1]!, email: null, status, expires_at: null, ...extra,
});

test("the next step names everyone the request waits for, and who signs next (fix round 1: by name, one or more)", () => {
  expect(nextStep("sent", [signer(1, "sent"), signer(2, "waiting")], false)).toBe("Waiting for Ann Lee to sign. Then Bo Two signs.");
  const together = [signer(1, "sent", { signing_group: 1 }), signer(2, "viewed", { signing_group: 1 }), signer(3, "waiting", { signing_group: 2 })];
  expect(nextStep("sent", together, false)).toBe("Waiting for Ann Lee and Bo Two to sign, at the same time. Then Cy Three signs.");
  const later = [signer(1, "sent"), signer(2, "waiting", { signing_group: 2 }), signer(3, "waiting", { signing_group: 2 })];
  expect(nextStep("sent", later, false)).toBe("Waiting for Ann Lee to sign. Then Bo Two and Cy Three sign.");
  expect(nextStep("partly_signed", [signer(1, "signed"), signer(2, "sent")], false)).toBe("Waiting for Bo Two to sign.");
  expect(nextStep("sent", [signer(1, "sent")], true)).toBe("The email to Ann Lee has not gone. Send it again from here or from the document.");
});

test("fix round 1: the held-email line names only the signers whose email has not gone", () => {
  const together = [signer(1, "sent", { signing_group: 1 }), signer(2, "sent", { signing_group: 1 }), signer(3, "waiting", { signing_group: 2 })];
  expect(nextStep("sent", together, true, [2])).toBe("The email to Bo Two has not gone. Send it again from here or from the document.");
  expect(nextStep("sent", together, true, [1, 2])).toBe("The email to Ann Lee and Bo Two has not gone. Send it again from here or from the document.");
  expect(nextStep("sent", together, true, [])).toBe("The email to Ann Lee and Bo Two has not gone. Send it again from here or from the document."); // none named: the turn
});

test("and what staff can do when it stopped", () => {
  expect(nextStep("expired", [signer(1, "expired")], false)).toBe("The link to Ann Lee expired. Open the document to send it again or give it a new deadline.");
  expect(nextStep("signed", [signer(1, "signed")], false)).toBe("Everyone signed. The signed copy is on the document's page.");
  expect(nextStep("declined", [signer(1, "signed"), signer(2, "declined")], false)).toBe("Bo Two declined. Nothing more happens unless you send a new one.");
  expect(nextStep("paper_requested", [signer(1, "paper_requested")], false)).toBe("Ann Lee asked for paper. Send it to them on paper.");
  expect(nextStep("voided", [signer(1, "voided")], false)).toBe("Voided. Nothing more happens.");
});

test("the deadline is the earliest link of the group whose turn it is", () => {
  expect(cardDeadline([signer(1, "signed", { expires_at: "2026-12-01T00:00:00Z" }), signer(2, "sent", { expires_at: "2026-12-05T00:00:00Z" }), signer(3, "viewed", { expires_at: "2026-12-03T00:00:00Z" })])).toBe(
    "2026-12-03T00:00:00Z",
  );
  expect(cardDeadline([signer(1, "signed")])).toBeNull();
});

test("the filters take only what they can use", () => {
  expect(cardFilters({ status: "waiting", signer: "  ann ", from: "2026-11-01", to: "nope", template: "12" })).toEqual({
    status: "waiting", statuses: ["sent", "viewed", "partly_signed"], signer: "ann", from: "2026-11-01", to: "", template: 12,
  });
  expect(cardFilters({ status: "drop table", template: "none", signer: "x".repeat(300) })).toMatchObject({ status: "", statuses: null, template: "none", signer: "x".repeat(100) });
  expect(cardFilters({ template: ["1", "2"], from: "2026-1-1" })).toMatchObject({ template: "", from: "" });
});
