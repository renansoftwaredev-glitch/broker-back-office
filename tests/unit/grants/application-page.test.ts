// Grant intelligence Task 23a fix round 1 (review 1: Important 2, Minors 3 and 5; ruling T23-c): what the application page draws. Readiness
// counts no time for a grant that is closed, historical or a program; a closed grant offers Withdraw and never Check eligibility again; a
// finding's fact shows its state as the check read it, and says when it changed since.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/actions/grant-applications", () => ({ startApplication: vi.fn(), withdrawApplication: vi.fn() }));

import { ApplicationActions } from "@/components/grants/application-actions";
import { FindingsTable } from "@/components/grants/findings-table";
import { ThreeResults } from "@/components/grants/three-results";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const status = (underlying: string, shown = underlying) => ({ shown, underlying, reason: null, verification: "verified" }) as never;
const results = (underlying: string, closed: boolean) =>
  text(renderToStaticMarkup(createElement(ThreeResults, {
    status: status(underlying), lastVerifiedAt: null, timeZone: "America/Chicago", closed, closedOn: null, decision: "eligible", reasons: [],
    ready: { level: "on_track", daysLeft: 30 }, prepDays: 21,
  })));

describe("ThreeResults readiness (Minor 3)", () => {
  it("counts the days for an open grant", () => expect(results("open", false)).toContain("30 days left; this application usually needs 21"));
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
  const finding = { id: 1, kind: "state", outcome: "unknown", severity: "hard", requirement_text: "Located in Texas", citation_url: "https://grants.gov/x",
    citation_section: "Eligibility", fact_id: 7, explanation: "Needs to be located in TX", missing: null, action: "Confirm this fact" };
  const table = (now: string, then: string | undefined) =>
    text(renderToStaticMarkup(createElement(FindingsTable, {
      findings: [finding], facts: new Map([[7, { id: 7, field_key: "state", claim: "Based in Texas", state: now }]]),
      checkedStates: new Map(then === undefined ? [] : [[7, then]]), links: { workspace: "/w", requirements: "/r" },
    })));
  it("shows the state the check read", () => expect(table("unconfirmed", "unconfirmed")).toContain("(not confirmed)"));
  it("says when the fact changed after the check", () => expect(table("confirmed", "unconfirmed")).toContain("(not confirmed when checked; confirmed now)"));
  it("a fact the check did not list reads as it is now", () => expect(table("confirmed", undefined)).toContain("(confirmed)"));
});
