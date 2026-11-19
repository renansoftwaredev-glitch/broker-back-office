// Phase 3 Task 28c (task-26b-review.md M-3, M-8): an owner's decisions on the requirement review and the Review page. A drafted rule whose
// citation is not a secure link says its citation is not available, never a bare section; each rule's Approve and Reject are equal
// choices, so neither is styled as the page's primary action; the review's approval is the primary one only where the page says so, and
// the editor's Save the review steps back while a saved review waits for the owner.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/actions/grant-reviews", () => ({ approveRequirementReview: vi.fn(), decideRule: vi.fn(), saveRequirementReview: vi.fn() }));

import { RequirementEditor, ReviewQueue, type RuleItem, RuleQueue } from "@/components/grants/requirement-editor";

const rule = (over: Partial<RuleItem>): RuleItem => ({
  id: 1, grantTitle: "A grant", grantHref: "/g", quote: "Applicants must be located in Ohio.", summary: "Located in Ohio", strict: "Must be met",
  cite: { href: null, section: "Section C. Eligibility, page 3" }, again: false, ...over,
});
const button = (markup: string, name: string) => markup.match(new RegExp(`<button[^>]*>${name}</button>`))?.[0] ?? "";

test("a drafted rule with no secure citation says its citation is not available, not a bare section", () => {
  const markup = renderToStaticMarkup(createElement(RuleQueue, { clientId: 1, items: [rule({ drafted: { title: "NOFO", page: 3 } })] }));
  expect(markup).toContain("Must be met · Citation not available");
  expect(markup).not.toContain("Section C. Eligibility, page 3");
  // a staff rule keeps its own section
  expect(renderToStaticMarkup(createElement(RuleQueue, { clientId: 1, items: [rule({})] }))).toContain("Must be met · Section C. Eligibility, page 3");
});

test("a rule's Approve and Reject are equal choices: neither is styled as the page's primary action", () => {
  const markup = renderToStaticMarkup(createElement(RuleQueue, { clientId: 1, items: [rule({}), rule({ id: 2 })] }));
  expect(button(markup, "Approve")).not.toBe("");
  expect(markup).not.toContain("bg-primary");
});

test("the review's approval is the primary action only where the page says so", () => {
  const item = { id: 5, grantTitle: "A grant", grantHref: "/g", reviewHref: "/g/r", read: 2, total: 2, missing: 0, resolved: true, complete: true, note: null, saved: "Nov 19, 2026" };
  expect(button(renderToStaticMarkup(createElement(ReviewQueue, { clientId: 1, items: [item], showGrant: false, primary: true })), "Approve the review")).toContain("bg-primary");
  expect(button(renderToStaticMarkup(createElement(ReviewQueue, { clientId: 1, items: [item, { ...item, id: 6 }] })), "Approve the review")).not.toContain("bg-primary");
});

test("Save the review is the primary action unless a saved review waits for the owner's approval", () => {
  const editor = (primary: boolean) => renderToStaticMarkup(createElement(RequirementEditor, {
    clientId: 1, opportunityId: 2, contentHash: "h1", sources: [], sentences: [], extras: [], textTooLong: false, codes: [], closeDate: null,
    deadline: { date: "", time: "", tz: "", quote: "", url: "" }, outcomeNote: "", today: "2026-11-19", primary,
  }));
  expect(button(editor(true), "Save the review")).toContain("bg-primary");
  expect(button(editor(false), "Save the review")).not.toContain("bg-primary");
});
