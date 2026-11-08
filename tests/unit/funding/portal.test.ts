import { describe, expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { nothingAsked, receivedLine } from "@/lib/funding/portal";

// The portal's pure pieces (Task F1-5a, funding spec §13.2): whether a link asks the client anything, and the closing line's count.

describe("nothingAsked (§13.2, EN673 (6))", () => {
  const none = { documents: [], authorizations: [], offers: [] };
  const portal = (application: boolean, details: boolean) => ({ application: { asked: application }, details: { asked: details } });

  test("a link with no request and no offer asks nothing", () => expect(nothingAsked(none, portal(false, false))).toBe(true));

  test("any one request or offer is something asked", () => {
    expect(nothingAsked({ ...none, documents: [{}] }, portal(false, false))).toBe(false);
    expect(nothingAsked({ ...none, authorizations: [{}] }, portal(false, false))).toBe(false);
    expect(nothingAsked({ ...none, offers: [{}] }, portal(false, false))).toBe(false);
    expect(nothingAsked(none, portal(true, false))).toBe(false); // the application's steps (F1-4 draws them)
    expect(nothingAsked(none, portal(false, true))).toBe(false); // the identity numbers
  });

  test("its words are EN673's", () => expect(LINK_COPY.nothingAsked).toBe("Nothing to do here right now. We will email you when we need something."));
});

describe("receivedLine: the closing line's count (§13.2), counts only", () => {
  test("nothing received yet, or nothing asked: no line", () => {
    expect(receivedLine(0, 3)).toBeNull();
    expect(receivedLine(0, 0)).toBeNull();
  });

  test("every document received", () => {
    expect(receivedLine(7, 7)).toBe("We received all 7 of your documents; for your privacy they are not shown here again.");
    expect(receivedLine(1, 1)).toBe("We received your document; for your privacy it is not shown here again.");
  });

  test("some received, with the count of each", () => {
    expect(receivedLine(3, 7)).toBe("We received 3 of your 7 documents; for your privacy they are not shown here again.");
    expect(receivedLine(1, 3)).toBe("We received 1 of your 3 documents; for your privacy it is not shown here again.");
  });

  test("its words pass the claims check", () => {
    for (const [r, t] of [[1, 1], [7, 7], [3, 7], [1, 3]] as const) expect(claimProblems(receivedLine(r, t)!)).toEqual([]);
  });
});
