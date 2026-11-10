import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/statements", () => ({ confirmStatementFigure: vi.fn(), readStatementAgain: vi.fn(), readStatements: vi.fn() }));

import type { ReviewCard, ReviewNumber } from "@/components/funding/deal/review";
import { ReviewPanel } from "@/components/funding/deal/review-panel";
import { textOf } from "../actions/fake-supabase";

// Task F1-10 (N4, M2) and fix round 1 (EN745, I2, I3): a number back for a check (a statement read or removed since it was confirmed, as
// Funding HQ counts it) is never left with only Correct to press, and never stamps a stale correction silently: it shows the value confirmed
// then and what the statements give now, with Confirm (the statements' number) and Confirm again (the value kept, with its note). A
// confirmed number offers only Correct.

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
const render = (n: ReviewNumber) =>
  renderToStaticMarkup(
    createElement(ReviewPanel, {
      opportunityId: 5,
      files: [],
      cards: [{ id: "nsfs", title: "NSFs", numbers: [n] } satisfies ReviewCard],
      flags: [],
      seenAt: "2026-11-04T15:00:00Z",
    }),
  );
const recheck = (now: string | null, changed: boolean | null = null) => ({ kind: "recheck" as const, words: "Statements read or removed since it was corrected on Nov 3, 2026", now, changed });
// fix round 2 (EN747, N2): each button says the number it takes, visibly, and its name starts with those words (WCAG 2.5.3)
const confirmNew = /<button[^>]*aria-label="Confirm 1 for NSFs, last 90 days"[^>]*>(?:(?!<\/button>)[\s\S])*Confirm 1<\/button>/;
const again = /<button[^>]*aria-label="Keep 2 for NSFs, last 90 days"[^>]*>(?:(?!<\/button>)[\s\S])*Keep 2<\/button>/;

describe("a number back for a check (I3)", () => {
  test("the corrected value, the statements' number now, Confirm for the new one and Confirm again for the kept one", () => {
    const html = render(number({ state: recheck("1") }));
    const text = textOf(html);
    expect(text).toContain("Statements read or removed since it was corrected on Nov 3, 2026");
    expect(text).toContain("The statements now give 1");
    expect(html).toMatch(/<span[^>]*>2<\/span>/); // the value confirmed then stays the large number
    expect(html).toMatch(confirmNew);
    expect(html).toMatch(again);
    expect(html).toMatch(/aria-label="Correct NSFs, last 90 days"/);
  });
  test("the statements give the same number: Confirm only (Confirm again would be the same press)", () => {
    const html = render(number({ state: recheck("2"), proposed: 2, kept: { value: 2, note: null } }));
    expect(html).toMatch(/<button[^>]*aria-label="Confirm 2 for NSFs, last 90 days"[^>]*>(?:(?!<\/button>)[\s\S])*Confirm 2<\/button>/);
    expect(html).not.toMatch(/Keep 2/);
  });
  // Task F1-8 (C471): the statements give the number proposed when it was confirmed: "still give"; another: "now give"
  test("C471: the same number as when it was confirmed reads still; another reads now", () => {
    expect(textOf(render(number({ state: recheck("1", false) })))).toContain("The statements still give 1");
    expect(textOf(render(number({ state: recheck("1", false) })))).not.toContain("now give");
    expect(textOf(render(number({ state: recheck("1", true) })))).toContain("The statements now give 1");
  });
  test("the statements give no number now (a statement only removed): Confirm again and Correct, no Confirm", () => {
    const html = render(number({ state: recheck(null), proposed: null }));
    expect(textOf(html)).toContain("The statements now give no number");
    expect(html).toMatch(again);
    expect(html).not.toMatch(/aria-label="Confirm /);
  });
});

describe("other states", () => {
  test("a confirmed number: Correct only", () => {
    const html = render(number({}));
    expect(html).not.toMatch(/aria-label="(Confirm|Keep) /);
    expect(html).toMatch(/aria-label="Correct NSFs, last 90 days"/);
  });
  test("nothing confirmed yet: Confirm, never Confirm again", () => {
    const html = render(number({ state: { kind: "check" }, kept: null, value: "1" }));
    expect(html).toMatch(confirmNew);
    expect(html).not.toMatch(/Keep /);
  });
});
