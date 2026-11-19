// Phase 3 Task 28c (task-26b-review.md M-3, M-8): an owner's decisions on the requirement review and the Review page. A drafted rule whose
// citation is not a secure link says its citation is not available, never a bare section; each rule's Approve and Reject are equal
// choices, so neither is styled as the page's primary action; the review's approval is the primary one only where the page says so, and
// the editor's Save the review steps back while a saved review waits for the owner.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/actions/grant-reviews", () => ({ approveRequirementReview: vi.fn(), decideRule: vi.fn(), saveRequirementReview: vi.fn() }));
vi.mock("@/lib/actions/grant-opportunities", () => ({ reviewManualGrant: vi.fn(), addManualGrant: vi.fn() }));

import { GrantQueue } from "@/components/grants/manual-grant-form";
import { RequirementEditor, ReviewQueue, type RuleItem, RuleQueue } from "@/components/grants/requirement-editor";
import { decisionPrimary } from "@/lib/grants/rule-form";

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

// Task 28c fix round 1 (ruling T28c-a, 26b M-2): a note is a rejection's, so Approve offers none: the note field is inside the Reject
// disclosure, with its own Reject the rule button, and no typed note can be dropped by an approval
test("a rule's note field is offered only with its rejection", () => {
  const markup = renderToStaticMarkup(createElement(RuleQueue, { clientId: 1, items: [rule({ drafted: { title: "NOFO", page: 3 } })] }));
  const details = markup.indexOf("<details");
  expect(details).toBeGreaterThan(-1);
  expect(markup.indexOf("<textarea")).toBeGreaterThan(details);
  expect(markup.slice(details)).toMatch(/<summary[^>]*aria-label="Reject: Located in Ohio"[^>]*>[\s\S]*Reject/);
  expect(button(markup.slice(0, details), "Approve")).not.toBe("");
  expect(button(markup.slice(details), "Reject the rule")).not.toBe("");
});

// Task 28c fix round 1 (ruling T28c-a, 26b M-8): exactly one primary action in every state of the requirement review; and the Review page's
// queues, lists of equal decisions, style none of their buttons as the page's primary action
test("the requirement review has exactly one primary action in every state, and it is the next step", () => {
  const primaries = (markup: string) => (markup.match(/<button[^>]*bg-primary[^>]*>/g) ?? []).length;
  const item = { id: 5, grantTitle: "A grant", grantHref: "/g", reviewHref: "/g/r", read: 2, total: 2, missing: 0, resolved: true, complete: true, note: null, saved: "Nov 19, 2026" };
  for (const admin of [false, true]) {
    for (const rulesWaiting of [false, true]) {
      for (const reviewWaiting of [false, true]) {
        const state = { admin, rulesWaiting, reviewWaiting };
        const primary = decisionPrimary(state);
        const shown = admin && (rulesWaiting || reviewWaiting); // the decisions show to owners and admins only
        const markup = [
          shown && rulesWaiting ? renderToStaticMarkup(createElement(RuleQueue, { clientId: 1, items: [rule({}), rule({ id: 2 })], showGrant: false, primary: primary === "rules" })) : "",
          shown && reviewWaiting ? renderToStaticMarkup(createElement(ReviewQueue, { clientId: 1, items: [item], showGrant: false, primary: primary === "review" })) : "",
          renderToStaticMarkup(createElement(RequirementEditor, {
            clientId: 1, opportunityId: 2, contentHash: "h1", sources: [], sentences: [], extras: [], textTooLong: false, codes: [], closeDate: null,
            deadline: { date: "", time: "", tz: "", quote: "", url: "" }, outcomeNote: "", today: "2026-11-19", primary: primary === "save",
          })),
        ].join("");
        expect(primaries(markup), JSON.stringify(state)).toBe(1);
        // the next step: deciding the rules while they wait beside a saved review, then approving it, else saving
        expect(primary, JSON.stringify(state)).toBe(admin && rulesWaiting && reviewWaiting ? "rules" : admin && reviewWaiting ? "review" : "save");
      }
    }
  }
  const rules = renderToStaticMarkup(createElement(RuleQueue, { clientId: 1, items: [rule({}), rule({ id: 2 })], primary: true }));
  expect(button(rules, "Approve")).toContain("bg-primary"); // the first rule's Approve, and only it
  expect(primaries(rules)).toBe(1);
});

test("the Review page's grants entered by hand have no primary-styled Approve", () => {
  const markup = renderToStaticMarkup(createElement(GrantQueue, {
    clientId: 1, empty: "None.", items: [1, 2].map((id) => ({ id, title: `Grant ${id}`, funder: null, officialUrl: null, when: "Entered Nov 19, 2026" })),
  }));
  expect(button(markup, "Approve")).not.toBe("");
  expect(markup).not.toContain("bg-primary");
});
