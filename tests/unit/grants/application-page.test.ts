// Grant intelligence Task 23a fix round 1 (review 1: Important 2, Minors 3 and 5; ruling T23-c): what the application page draws. Readiness
// counts no time for a grant that is closed, historical or a program; a closed grant offers Withdraw and never Check eligibility again; a
// finding's fact shows its state as the check read it, and says when it changed since.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/actions/grant-applications", () => ({ startApplication: vi.fn(), withdrawApplication: vi.fn() }));
vi.mock("@/lib/actions/grant-judgements", () => ({ recordJudgement: vi.fn(), decideJudgement: vi.fn() }));

import { ApplicationActions } from "@/components/grants/application-actions";
import { FindingsTable } from "@/components/grants/findings-table";
import { type JudgementItem, JudgementPanel } from "@/components/grants/judgement-panel";
import { ThreeResults } from "@/components/grants/three-results";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const status = (underlying: string, shown = underlying) => ({ shown, underlying, reason: null, verification: "verified" }) as never;
const results = (underlying: string, closed: boolean, checked = { words: "Checked Nov 14, 2026", stale: false }) =>
  text(renderToStaticMarkup(createElement(ThreeResults, {
    status: status(underlying), lastVerifiedAt: null, timeZone: "America/Chicago", closed, closedOn: null, decision: "eligible", reasons: [], checked,
    ready: { level: "on_track", daysLeft: 30 }, prepDays: 21,
  })));

describe("ThreeResults: when the decision was checked (fix wave A, F-A4)", () => {
  it("says the day, or that the result may be out of date instead", () => {
    expect(results("open", false)).toContain("Checked Nov 14, 2026");
    const old = results("open", false, { words: "This result may be out of date", stale: true });
    expect(old).toContain("This result may be out of date");
    expect(old).not.toContain("Checked Nov");
  });
});

describe("ThreeResults readiness (Minor 3)", () => {
  it("counts the days for an open grant, to the deadline it names (FR-3, L13)", () =>
    expect(results("open", false).replaceAll("&#x27;", "'")).toContain("30 days left to the close date on the grant's record; this application usually needs 21 days"));
  it.each([["closed", true], ["historical", true], ["program_only", false]])("counts no time for a grant whose status is %s", (underlying, closed) => {
    const out = results(underlying, closed);
    expect(out).not.toContain("On track");
    expect(out).not.toContain("days left");
    expect(out).toContain("Not counted");
  });
});

describe("ApplicationActions on a closed grant (T23-c)", () => {
  const actions = (closed: boolean) =>
    text(renderToStaticMarkup(createElement(ApplicationActions, { workspaceId: 1, opportunityId: 2, applicationId: 3, checked: true, ended: null, closed })));
  it("offers Withdraw and no Check eligibility again", () => {
    expect(actions(true)).toContain("Withdraw");
    expect(actions(true)).not.toContain("Check eligibility");
    expect(actions(true)).toContain("A closed grant is not checked again");
    expect(actions(false)).toContain("Check eligibility again");
  });
});

describe("FindingsTable fact state (Minor 5)", () => {
  const finding = { id: 1, requirement_id: null, kind: "state", outcome: "unknown", severity: "hard", requirement_text: "Located in Texas", citation_url: "https://grants.gov/x",
    citation_section: "Eligibility", fact_id: 7, explanation: "Needs to be located in TX", missing: null, action: "Confirm this fact" };
  const table = (now: string, then: string | undefined) =>
    text(renderToStaticMarkup(createElement(FindingsTable, {
      findings: [finding], facts: new Map([[7, { id: 7, field_key: "state", claim: "Based in Texas", state: now }]]),
      checkedStates: new Map(then === undefined ? [] : [[7, then]]), links: { workspace: "/w", requirements: "/r", grant: "/g", review: "/v", check: "/c", sources: "/s" }, reviewState: null, admin: true, waiting: new Set<number>(),
    })));
  it("shows the state the check read", () => expect(table("unconfirmed", "unconfirmed")).toContain("(not confirmed)"));
  it("says when the fact changed after the check", () => expect(table("confirmed", "unconfirmed")).toContain("(not confirmed when checked; confirmed now)"));
  it("a fact the check did not list reads as it is now", () => expect(table("confirmed", undefined)).toContain("(confirmed)"));
  // Task 25 (T25-c): a staff entry's claim already starts with its question (claimFor), so the question is said once
  it("names the fact's question once", () => {
    const named = (claim: string) =>
      text(renderToStaticMarkup(createElement(FindingsTable, {
        findings: [finding], facts: new Map([[7, { id: 7, field_key: "state", claim, state: "confirmed" }]]), checkedStates: new Map(), links: { workspace: "/w", requirements: "/r", grant: "/g", review: "/v", check: "/c", sources: "/s" }, reviewState: null, admin: true, waiting: new Set<number>(),
      })));
    expect(named("State: TX")).toContain("State: TX (confirmed)");
    expect(named("State: TX")).not.toContain("State: State:");
    expect(named("Based in Texas")).toContain("State: Based in Texas (confirmed)");
  });
});

// Task 23b (ruling T23-e): an `other` rule is judged by hand on the page; the finding names its staff judgement and points to it
describe("staff judgements on the application page (T23-e)", () => {
  const other = { id: 2, requirement_id: 80, kind: "other", outcome: "met", severity: "hard", requirement_text: "The project must be in a rural area.",
    citation_url: "https://grants.gov/x", citation_section: "NOFO p. 4", fact_id: 9, explanation: "A staff judgement says this is met", missing: null,
    action: "An owner or admin confirms or rejects this judgement" };
  it("the finding names its fact a staff judgement (its note is in the explanation) and its next step is the judgement on this page", () => {
    const html = renderToStaticMarkup(createElement(FindingsTable, {
      findings: [other], facts: new Map([[9, { id: 9, field_key: null, claim: "Lake County is rural", state: "confirmed" }]]), checkedStates: new Map(),
      links: { workspace: "/w", requirements: "/r", grant: "/g", review: "/v", check: "/c", sources: "/s" }, reviewState: null, admin: true, waiting: new Set<number>(),
    }));
    expect(text(html)).toContain("Staff judgement (confirmed)");
    expect(text(html)).not.toContain("Staff judgement: Lake County is rural");
    expect(html).toContain('href="#judge-80"');
  });

  const item = (o: Partial<JudgementItem> = {}): JudgementItem => ({
    id: 9, outcome: "met", state: "unconfirmed", note: "Lake County is rural", recorded: "Recorded by s@example.com, Nov 14, 2026", decided: null, ...o,
  });
  const panel = (items: JudgementItem[], canRecord: boolean, canDecide: boolean) =>
    text(renderToStaticMarkup(createElement(JudgementPanel, { applicationId: 3, requirementId: 80, title: "Rural area", items, canRecord, canDecide })));

  it("with no judgement it says so and offers to record one", () => {
    const out = panel([], true, false);
    expect(out).toContain("Not judged yet, so this rule needs verification.");
    expect(out).toContain("Record judgement");
    expect(out).not.toContain("Record a new judgement");
  });
  it("a confirmed judgement the facts changed after says it is out of date, and offers to record it again (fix wave A, F-A6)", () => {
    const out = panel([item({ state: "stale", decided: "Confirmed by o@example.com: Checked the map" })], true, true);
    expect(out).toContain("Out of date: the customer&#x27;s facts changed after it was confirmed");
    expect(out).not.toContain("Confirm judgement");
    expect(out).toContain("Record judgement");
    expect(out).not.toContain("Record a new judgement"); // the form is open, not folded away
  });
  it("only an owner or admin is offered Confirm and Reject, and only on a judgement waiting for them", () => {
    expect(panel([item()], true, true)).toContain("Confirm judgement");
    expect(panel([item()], true, false)).not.toContain("Confirm judgement");
    expect(panel([item({ state: "confirmed", decided: "Confirmed by o@example.com: Checked the map" })], true, true)).not.toContain("Confirm judgement");
  });
  it("shows each judgement's outcome, state, note and who decided it; a live one leaves a new judgement behind a disclosure", () => {
    const out = panel([item({ state: "confirmed", outcome: "not_met", decided: "Confirmed by o@example.com: Checked the map" })], true, false);
    expect(out).toContain("Not met Confirmed Lake County is rural Recorded by s@example.com, Nov 14, 2026 Confirmed by o@example.com: Checked the map");
    expect(out).toContain("Record a new judgement");
    expect(panel([item({ state: "rejected" })], true, false)).not.toContain("Record a new judgement");
  });
  it("an application that can no longer change records nothing", () => expect(panel([item()], false, false)).not.toMatch(/Record judgement|Record a new judgement/));
});

