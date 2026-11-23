// FR-3 fix round 1 (M-3): "Verified fact" never shows on an award record: not on a comparable award's own statement, not in "Builds on" when an
// analysis cites one, and the verified-fact tip no longer names award records.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/actions/grant-briefs", () => ({ addClaim: vi.fn(), removeClaim: vi.fn() }));

import { CLAIM_TIPS, ClaimRow } from "@/components/grants/claim-row";
import type { ClaimView } from "@/lib/grants/data";

const view = (over: Partial<ClaimView>): ClaimView => ({
  id: 1, section: "strengths", claimType: "reasonable_analysis", text: "The narrative can lead with the rural supply chain.", origin: "model", needs: "none",
  neededFactKey: null, neededDocKind: null, neededOther: null, removed: null, awardCount: null, sources: [], ...over,
});
const render = (claim: ClaimView) => renderToStaticMarkup(createElement(ClaimRow, {
  claim, today: "2026-11-23", timeZone: "America/Chicago", researchHref: "/r", applicationHref: "/a", evidenceHref: "/e", programHref: "/p", removable: false,
}));

describe("ClaimRow labels", () => {
  it("names a cited comparable award as an award record in Builds on", () => {
    const html = render(view({ sources: [{ kind: "claim", text: "TEST DATA: Cedar Recipient 1, TX, $40,000.", claimType: "verified_fact", section: "comparable_awards", sourceKinds: ["award"] }] }));
    expect(html).toContain("Builds on (Award record):");
    expect(html).not.toContain("Verified fact");
  });
  it("keeps Verified fact in Builds on for a statement that rests on a customer fact", () => {
    const html = render(view({ sources: [{ kind: "claim", text: "The customer's request is $40,000.", claimType: "verified_fact", section: "budget", sourceKinds: ["other"] }] }));
    expect(html).toContain("Builds on (Verified fact):");
  });
  it("labels a comparable award whose record cannot be read as an award record", () => {
    const html = render(view({ section: "comparable_awards", claimType: "verified_fact", text: "TEST DATA: Cedar Recipient 2, TX, $45,000.", sources: [] }));
    expect(html).toContain(">Award record<");
    expect(html).not.toContain("Verified fact");
  });
  it("the verified-fact tip names no award record", () => {
    expect(CLAIM_TIPS.verified_fact).not.toMatch(/award/i);
  });
});
