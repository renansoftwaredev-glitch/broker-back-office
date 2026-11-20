// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Task F2-L. Ruling EN951 (C584): on a business funding deal the readiness card shows "Verified tradelines", "Business bureau score" and
// "D-U-N-S number" without a pass or fail (no source gives a business funding lender's cutoff for them); every other pipeline and the
// contact page keep today's checklist. C587: on the deal page the sixth phase reads Closing until Mark funded, and before the client chose
// the header's button never offers Closing. C588 (e): "ID already in" matches an owner by id, never by first name.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { type BandRequest, idsOfOthers, ownerIdRequests, type OwnerRow } from "@/components/funding/deal/band";
import { FundingDeal } from "@/components/funding/deal/funding-deal";
import { Route } from "@/components/funding/deal/route";
import { loadReadiness } from "@/lib/data/readiness";
import { dayWords } from "@/lib/format";
import { moveTarget, type Phase, PHASES, phaseName, routeStops, stageWords, whereWords } from "@/lib/funding/phases";
import { type Lane, readiness, type ReadinessFacts, type ReadinessInputs } from "@/lib/funding/readiness";
import type { WantedItem } from "@/lib/funding/missing";
import { fake } from "../actions/fake-supabase";

const TODAY = "2026-11-19";
const now = <T>(value: T) => ({ value, as_of: TODAY });
const facts: ReadinessFacts = {
  verifiedTradelines: 1, bureauScorePresent: false, softPullAuthorized: false, documentsReady: null, lender: null, annualIncomeCents: null, monthlyDebtCents: null,
};
// the business lane's inputs: the three judged items ready, no D-U-N-S number yet
const business: NonNullable<ReadinessInputs["business"]> = {
  entity: now(true), ein: now(true), bank_account: now(true), address_phone_consistent: now(true), duns_issued: now(false), payments_past_terms: now(0), years_in_business: now(3),
};
const MOVED = ["D-U-N-S number", "Verified tradelines", "Business bureau score"];
const judged = (lane: Lane) => [...lane.blockedBy, ...lane.notYetBy];

describe("EN951 (C584): what the readiness card judges on a business funding deal", () => {
  test("tradelines, the business bureau score and the D-U-N-S number are shown without a pass or fail, and count in no N of M", () => {
    const lane = readiness({ business }, facts, TODAY, undefined, "business_funding").business;
    expect(lane).toMatchObject({ ready: 3, total: 3, blockers: [], blockedBy: [], notYet: [], stale: [] });
    expect(lane.shown).toEqual([
      { label: "D-U-N-S number", value: `not issued (as of ${dayWords(TODAY)})` },
      { label: "Verified tradelines", value: "1" },
      { label: "Business bureau score", value: "none on file" },
      { label: "Years in business", value: `3 (as of ${dayWords(TODAY)})` },
    ]);
    const done = readiness({ business: { ...business, duns_issued: now(true) } }, { ...facts, verifiedTradelines: 2, bureauScorePresent: true }, TODAY, undefined, "business_funding").business;
    expect(done.shown.slice(0, 3).map((s) => s.value)).toEqual([`issued (as of ${dayWords(TODAY)})`, "2", "on file"]);
  });

  test("the entity, EIN and bank account, the address and phone and payments past terms stay judged", () => {
    const lane = readiness({ business: { ...business, ein: now(false), payments_past_terms: now(2) } }, facts, TODAY, undefined, "business_funding").business;
    expect(lane.blockedBy).toEqual(["Business entity, EIN and bank account", "Payments past terms"]);
    expect(lane.blockers).toEqual(["No EIN yet", "2 payments past terms"]);
    const none = readiness({}, facts, TODAY, undefined, "business_funding").business;
    expect(none.notYetBy).toEqual(["Business entity, EIN and bank account", "Address and phone consistent", "Payments past terms"]);
    expect(none.shown.map((s) => s.label)).toEqual(["Verified tradelines", "Business bureau score"]); // a D-U-N-S answer not entered is not shown
  });

  test("a D-U-N-S answer older than the refresh age is shown and needs a refresh", () => {
    const lane = readiness({ business: { ...business, duns_issued: { value: true, as_of: "2026-01-02" } } }, facts, TODAY, undefined, "business_funding").business;
    expect(lane.stale).toEqual(["D-U-N-S number: needs refresh"]);
    expect(lane.total).toBe(3);
  });

  test("every other pipeline and the contact page keep today's checklist", () => {
    for (const key of [undefined, null, "business_credit", "personal_funding", "credit_repair"]) {
      const lane = readiness({ business }, facts, TODAY, undefined, key).business;
      expect(lane.total, String(key)).toBe(6);
      expect(judged(lane), String(key)).toEqual(expect.arrayContaining(MOVED));
      expect(lane.shown.map((s) => s.label), String(key)).toEqual(["Years in business"]);
    }
  });

  describe("loadReadiness", () => {
    beforeEach(() => {
      fake.reset();
      fake.ok("opportunities.select", []);
      fake.ok("authorizations.select", []);
      fake.ok("readiness_inputs.select", { inputs: { business } });
    });
    test("the deal page's pipeline rules the card; the growth card's business credit line reads business credit's own judgement", async () => {
      const supabase = fake.client() as never;
      const deal = await loadReadiness(supabase, 7, 5, "America/Chicago", null, "business_funding");
      expect(deal.result.business.total).toBe(3);
      expect(deal.result.business.blockedBy).toEqual([]);
      expect(deal.credit).toEqual(["D-U-N-S number", "Verified tradelines", "Business bureau score"]);
      const contact = await loadReadiness(supabase, 7, 5, "America/Chicago");
      expect(contact.result.business.total).toBe(6);
      expect(contact).not.toHaveProperty("credit"); // the contact page's card gets nothing new
    });
  });
});

describe("C587: the sixth phase reads Closing until Mark funded", () => {
  test("its name, its stage words and the header", () => {
    expect(phaseName("funded", false)).toBe("Closing");
    expect(phaseName("funded", true)).toBe("Funded");
    expect(phaseName("offers", false)).toBe("Offers");
    expect(stageWords("funded", "Closing", false)).toBe("Closing");
    expect(stageWords("funded", "Funded", true)).toBe("Funded");
    expect(stageWords("offers", "Offer Accepted", false)).toBe("Offers · Offer Accepted");
    expect(whereWords("funded", "funded", "Closing", false)).toEqual({ phase: "Closing", detail: null });
  });

  const stages = [
    { key: "decisions_in", kind: "open" }, { key: "offer_accepted", kind: "open" }, { key: "closing", kind: "open" }, { key: "funded", kind: "won" },
  ];
  const after = (key: string) => stages[stages.findIndex((s) => s.key === key) + 1]!;
  test("before the client chose, the header's button never offers Closing", () => {
    // Offers, the stage already at its last stage: the stage right after is Closing's, which only a choice opens
    expect(moveTarget("call", "offers", "business_funding", "offer_accepted", stages, after("offer_accepted"), false)).toBeNull();
    expect(moveTarget("offers", "offers", "business_funding", "offer_accepted", stages, after("offer_accepted"), false)).toBeNull();
    // F2-M (EN956 1): nor Offer Accepted, whose record (the client's choice) is not there; a choice moves the route to Closing, not the stage
    expect(moveTarget("call", "offers", "business_funding", "decisions_in", stages, after("decisions_in"), false)).toBeNull();
    expect(moveTarget("offers", "offers", "business_funding", "decisions_in", stages, after("decisions_in"), false)).toBeNull();
    expect(moveTarget("call", "offers", "business_funding", "decisions_in", stages, after("decisions_in"), true)?.key).toBe("offer_accepted");
    // once the client chose, the headline's move goes to Closing
    expect(moveTarget("move", "funded", "business_funding", "offer_accepted", stages, after("offer_accepted"), true)?.key).toBe("closing");
  });

  test("before the client chose, nor a stage the client added after Offer Accepted (EN958, review M2)", () => {
    // a file moved to Offer Accepted by hand, with an open stage the client added after it (in Offers by fileStagePhase)
    const added = [
      { key: "decisions_in", kind: "open" }, { key: "offer_accepted", kind: "open" }, { key: "bank_review", kind: "open" },
      { key: "closing", kind: "open" }, { key: "funded", kind: "won" },
    ];
    const next = added[2]!;
    expect(moveTarget("call", "offers", "business_funding", "offer_accepted", added, next, false)).toBeNull();
    expect(moveTarget("offers", "offers", "business_funding", "offer_accepted", added, next, false)).toBeNull();
    // after a choice it is offered as before
    expect(moveTarget("call", "offers", "business_funding", "offer_accepted", added, next, true)?.key).toBe("bank_review");
    // a stage the client added before Offer Accepted is still offered before a choice
    const early = [{ key: "decisions_in", kind: "open" }, { key: "bank_review", kind: "open" }, ...stages.slice(1)];
    expect(moveTarget("call", "offers", "business_funding", "decisions_in", early, early[1]!, false)?.key).toBe("bank_review");
  });

  const lines = Object.fromEntries(PHASES.map((p) => [p, { stop: `${p} line`, folded: `${p} folded`, opens: null, passed: null }])) as never;
  const stopsAt = (funded: boolean) => routeStops("funded", {}, { funded } as Partial<Record<Phase, boolean>>);
  test("the route's sixth stop and the sixth phase", () => {
    const route = (funded: boolean) =>
      renderToStaticMarkup(createElement(Route, { stops: stopsAt(funded), current: "funded", funded, lines: Object.fromEntries(PHASES.map((p) => [p, `${p} line`])) as Record<Phase, string> }));
    expect(route(false)).toContain("Phase 6 of 6, </span>Closing");
    expect(route(false)).not.toContain("Funded");
    expect(route(true)).toContain("Phase 6 of 6, </span>Funded");

    const page = (funded: boolean) =>
      renderToStaticMarkup(
        createElement(FundingDeal, {
          header: null, headline: { sentence: ["Closing."], facts: [], actions: [] }, hrefs: { call: null, email: null, programs: "/p", renewal: null }, missing: null,
          current: "funded", funded, stops: stopsAt(funded).map((s) => ({ ...s, open: s.phase === "funded" })), lines, fileSoFar: null, more: null,
          phases: Object.fromEntries(PHASES.map((p) => [p, { title: phaseName(p, funded), content: null }])) as never,
        }),
      );
    expect(page(false)).toContain("Phase 6 of 6, Closing, current");
    expect(page(false)).not.toMatch(/Phase 6 of 6, Funded/);
    expect(page(true)).toContain("Phase 6 of 6, Funded, done");
  });
});

describe("C588 (e): an owner's ID already in matches that owner by id", () => {
  const OWNERS: OwnerRow[] = [
    { id: 1, name: "Dana Wells", first: "Dana", share: 40, email: "dana@example.com", applicant: true, signedAt: "2026-11-02T15:00:00Z", askedAt: null },
    { id: 2, name: "Luis Ortega", first: "Luis", share: 30, email: "luis.o@example.com", applicant: false, signedAt: "2026-11-03T15:00:00Z", askedAt: null },
    { id: 3, name: "Luis Reyes", first: "Luis", share: 30, email: "luis.r@example.com", applicant: false, signedAt: null, askedAt: null },
  ];
  const ID: WantedItem = { key: "owner_id", stipId: null, title: "A photo ID for each owner", phase: "application", askedBy: [null], state: "not_asked", dueOn: null };
  const danaGave: BandRequest = {
    itemKey: "owner_id", stipId: null, status: "accepted", createdAt: "2026-11-04T15:00:00Z", receivedAt: null, open: true, linkId: 1, linkMade: "2026-11-01T15:00:00Z",
  };
  test("two owners with one first name: one's ID in, the other still waits", () => {
    const links = [
      { id: 2, contact_id: 2, created_at: "2026-11-03T15:00:00Z", state: "active", document_requests: [{ status: "accepted", item_key: "owner_id", stip_id: null, created_at: "2026-11-03T15:00:00Z" }] },
    ];
    const requests = [danaGave, ...ownerIdRequests(links, OWNERS, [2])];
    expect(requests[1]).toMatchObject({ owner: "Luis", ownerId: 2 });
    expect(idsOfOthers(ID, requests, OWNERS)).toEqual(["Luis"]); // Luis Reyes, whose ID is not in
    expect(idsOfOthers(ID, [...requests, { ...requests[1]!, linkId: 3, ownerId: 3 }], OWNERS)).toEqual([]); // both in
  });
});
