import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/statements", () => ({ confirmStatementFigure: vi.fn(), readStatementAgain: vi.fn(), readStatements: vi.fn() }));

import type { ReviewCard, ReviewNumber } from "@/components/funding/deal/review";
import { ReviewPanel } from "@/components/funding/deal/review-panel";

// Task F1-10 (N4, M2): Review is never left needing a person with only Correct to press. A corrected number read again since (recheck) and,
// while Check this holds a flag nobody has looked at, every confirmed number offer Confirm again, which keeps the confirmed value and its
// note; with nothing to look at, a confirmed number offers only Correct.

const number = (over: Partial<ReviewNumber>): ReviewNumber => ({
  key: "nsfs_90d",
  label: "NSFs, last 90 days",
  value: "2",
  proposed: 1,
  input: "count",
  source: null,
  detail: [],
  state: { kind: "confirmed", words: "Confirmed by maya@example.com, Nov 3, 2026 · corrected" },
  kept: { value: 2, note: "One more on page 3" },
  ...over,
});
const render = (n: ReviewNumber, recheck: boolean) =>
  renderToStaticMarkup(
    createElement(ReviewPanel, {
      opportunityId: 5,
      files: [],
      cards: [{ id: "nsfs", title: "NSFs", numbers: [n] } satisfies ReviewCard],
      flags: [],
      seenAt: "2026-11-04T15:00:00Z",
      recheck,
    }),
  );
const again = /<button[^>]*aria-label="Confirm again NSFs, last 90 days: 2"/;

describe("Confirm again (N4, M2)", () => {
  test("a corrected number read again since: its words, Confirm again and Correct, never Confirm on the new proposal", () => {
    const html = render(number({ state: { kind: "recheck", words: "A statement behind it was read again since it was corrected on Nov 3, 2026" } }), false);
    expect(html).toContain("A statement behind it was read again since it was corrected on Nov 3, 2026");
    expect(html).toMatch(again);
    expect(html).not.toMatch(/aria-label="Confirm NSFs/);
    expect(html).toMatch(/aria-label="Correct NSFs, last 90 days"/);
  });
  test("a confirmed number while a flag waits to be looked at: Confirm again", () => expect(render(number({}), true)).toMatch(again));
  test("a confirmed number with nothing to look at: Correct only", () => {
    const html = render(number({}), false);
    expect(html).not.toMatch(/Confirm again/);
    expect(html).toMatch(/aria-label="Correct NSFs, last 90 days"/);
  });
  test("nothing confirmed yet: Confirm, never Confirm again", () => {
    const html = render(number({ state: { kind: "check" }, kept: null, value: "1" }), true);
    expect(html).toMatch(/aria-label="Confirm NSFs, last 90 days: 1"/);
    expect(html).not.toMatch(/Confirm again/);
  });
});
