// Phase 3 Task 36 (spec §13): guideFor, nextStep and packetBlock over one application's stored state. Pure.
import { describe, expect, it } from "vitest";
import { APP_ROUTES } from "@/lib/monitoring/app-routes";
import { guideFor, nextStep, packetBlock, type GuideSnapshot } from "@/lib/grants/guide/steps";
import { BRIEF_AGAIN_LABEL, changedAfterRelease, noteStage, PACKET_BLOCK_WORDS } from "@/lib/grants/guide/words";

const BASE = "/clients/7/grants/applications/42";
const ready: GuideSnapshot = {
  base: BASE, clientId: 7, applicationId: 42, opportunityId: 9, workspaceId: 3, stage: "strategy_approval", decision: "eligible", closed: false, missingFactKeys: [],
  unconfirmedRuleFacts: 0, reviewApproved: true, mayCoverServices: true, disclosureReviewed: true, profileState: "approved",
  brief: { state: "approved", recommendation: "proceed" }, signoffs: { objectives: true, budget: true, professional: "reviewed" }, openEvidence: 0,
  professionalPoints: [{ key: "cost_share", text: "The grant requires cost share." }], testData: false,
};
const snap = (o: Partial<GuideSnapshot> = {}): GuideSnapshot => ({ ...ready, ...o });
const keys = (s: GuideSnapshot) => guideFor(s).map((x) => x.key);
const cur = (s: GuideSnapshot) => guideFor(s).filter((x) => x.state === "current");
const step = (s: GuideSnapshot, key: string) => guideFor(s).find((x) => x.key === key)!;

describe("guideFor", () => {
  it("is all done, with no current step, when everything is stored", () => {
    expect(guideFor(ready).every((x) => x.state === "done")).toBe(true);
    expect(nextStep(ready)).toBeNull();
  });
  it("lists the eleven steps in order", () => {
    expect(keys(ready)).toEqual(["profile", "documents", "rules", "eligibility", "disclosure", "research", "brief", "ask_client", "professional", "decide", "writing"]);
  });
  it("missing fact keys make profile current and everything after it upcoming or blocked", () => {
    const g = guideFor(snap({ missingFactKeys: ["annual_revenue"] }));
    expect(g[0]!.state).toBe("current");
    expect(g.slice(1).every((x) => x.state === "upcoming")).toBe(true);
  });
  it("has exactly one current step in each partial state", () => {
    const cases: Partial<GuideSnapshot>[] = [
      { missingFactKeys: ["a"] }, { unconfirmedRuleFacts: 2 }, { reviewApproved: false }, { decision: null }, { disclosureReviewed: false },
      { profileState: "ready" }, { brief: { state: "none", recommendation: null } }, { brief: { state: "stale", recommendation: "proceed" } },
      { signoffs: { objectives: true, budget: false, professional: "none" } }, { openEvidence: 1 }, { signoffs: { objectives: true, budget: true, professional: "none" } },
      { brief: { state: "ready", recommendation: "proceed" } }, { brief: { state: "approved", recommendation: "investigate" } }, { testData: true },
    ];
    for (const c of cases) expect(cur(snap(c)), JSON.stringify(c)).toHaveLength(1);
  });
  it("leaves disclosure out when the grant may not cover our services", () => {
    expect(keys(snap({ mayCoverServices: false }))).not.toContain("disclosure");
  });
  it("gives one step only for an INELIGIBLE decision, with Withdraw", () => {
    const g = guideFor(snap({ decision: "ineligible" }));
    expect(g).toHaveLength(1);
    expect(g[0]!.title).toBe("This customer no longer meets a hard rule");
    expect(g[0]!.state).toBe("current");
    expect(g[0]!.action?.label).toBe("Withdraw");
  });
  it("makes eligibility current with no decision, and blocks research and brief", () => {
    const s = snap({ decision: null, profileState: "none", brief: { state: "none", recommendation: null } });
    expect(nextStep(s)?.key).toBe("eligibility");
    expect(step(s, "research").state).toBe("blocked");
    expect(step(s, "brief").state).toBe("blocked");
    expect(step(s, "research").blockedBy).toBeTruthy();
  });
  it("makes brief current with Build the brief again when stale", () => {
    const s = snap({ brief: { state: "stale", recommendation: "proceed" } });
    expect(nextStep(s)?.key).toBe("brief");
    expect(nextStep(s)?.action?.label).toBe("Build the brief again");
  });
  it("marks ask_client done only with both sign-offs and no open evidence", () => {
    expect(step(snap(), "ask_client").state).toBe("done");
    expect(nextStep(snap({ openEvidence: 1 }))?.key).toBe("ask_client");
    expect(nextStep(snap({ signoffs: { objectives: true, budget: false, professional: "reviewed" } }))?.key).toBe("ask_client");
    expect(nextStep(snap({ signoffs: { objectives: false, budget: true, professional: "reviewed" } }))?.key).toBe("ask_client");
  });
  it("lists every professional point in the professional step", () => {
    const pts = [{ key: "a", text: "Point one." }, { key: "b", text: "Point two." }];
    const s = snap({ professionalPoints: pts, signoffs: { objectives: true, budget: true, professional: "none" } });
    const p = step(s, "professional");
    expect(p.state).toBe("current");
    expect(p.who).toBe("grant_professional");
    for (const x of pts) expect(p.why).toContain(x.text);
    expect(step(snap({ signoffs: { objectives: true, budget: true, professional: "waived" } }), "professional").state).toBe("done");
  });
  it("gives decide to an owner or admin, and says only Decline is possible on a closed grant", () => {
    const s = snap({ closed: true, brief: { state: "ready", recommendation: "decline" } });
    expect(step(s, "decide").who).toBe("owner_or_admin");
    expect(step(s, "decide").why + (step(s, "decide").action?.label ?? "")).toMatch(/only Decline/i);
    expect(step(snap(), "decide").why).not.toMatch(/only Decline/i);
  });
  it("gives writing no one to act, done only when the packet has no block", () => {
    expect(step(ready, "writing").who).toBeNull();
    expect(step(ready, "writing").state).toBe("done");
    const s = snap({ brief: { state: "approved", recommendation: "decline" } });
    expect(packetBlock(s)).toBe("recommendation_not_proceed");
    expect(nextStep(s)?.key).toBe("writing");
  });
  // final review I-4: the words are true in every state. Blocked, the step says so and why (the block's words); after Decline it offers Withdraw
  it("titles the writing step Not ready for writing, with the block's words as its reason, while a block stands", () => {
    expect(step(ready, "writing")).toMatchObject({ title: "Ready for writing", why: "Everything the writer needs is stored.", action: null, blockedBy: null });
    const cases: [Partial<GuideSnapshot>, string][] = [
      [{ brief: { state: "approved", recommendation: "investigate" } }, PACKET_BLOCK_WORDS.recommendation_not_proceed],
      [{ decision: "needs_verification" }, PACKET_BLOCK_WORDS.not_eligible],
      [{ testData: true }, PACKET_BLOCK_WORDS.test_data],
      [{ brief: { state: "ready", recommendation: "proceed" } }, PACKET_BLOCK_WORDS.brief_not_approved],
    ];
    for (const [c, words] of cases) {
      expect(step(snap(c), "writing"), JSON.stringify(c)).toMatchObject({ title: "Not ready for writing", why: words, blockedBy: null });
      expect(step(snap(c), "writing").why).not.toContain("Everything the writer needs");
    }
    expect(nextStep(snap({ testData: true }))).toMatchObject({ key: "writing", state: "current", title: "Not ready for writing", why: PACKET_BLOCK_WORDS.test_data, action: null });
  });
  it("offers Withdraw on the writing step after a brief approved as Decline", () => {
    const declined = snap({ brief: { state: "approved", recommendation: "decline" } });
    expect(nextStep(declined)).toMatchObject({
      key: "writing", title: "Not ready for writing", why: PACKET_BLOCK_WORDS.recommendation_not_proceed, action: { label: "Withdraw", href: BASE },
    });
    // not before it is in force (moved back to strategy work), and not for Investigate further
    expect(step(snap({ stage: "strategy_in_progress", brief: { state: "approved", recommendation: "decline" } }), "writing").action).toBeNull();
    expect(step(snap({ brief: { state: "approved", recommendation: "investigate" } }), "writing").action).toBeNull();
  });
  // FR-1 fix round 1 (re-review I-4): a Decline offers Withdraw whatever block comes first: a closed grant ("Only Decline is possible now"), a
  // customer not marked eligible, test data
  it("offers Withdraw after an approved Decline whatever the packet block is", () => {
    const decline = { brief: { state: "approved" as const, recommendation: "decline" as const } };
    const cases: [Partial<GuideSnapshot>, string][] = [
      [{ ...decline, closed: true }, PACKET_BLOCK_WORDS.grant_closed],
      [{ ...decline, decision: "needs_verification" }, PACKET_BLOCK_WORDS.not_eligible],
      [{ ...decline, testData: true }, PACKET_BLOCK_WORDS.test_data],
    ];
    for (const [c, words] of cases) {
      expect(step(snap(c), "writing"), JSON.stringify(c)).toMatchObject({
        title: "Not ready for writing", why: words, action: { label: "Withdraw", href: BASE },
      });
    }
    expect(nextStep(snap({ ...decline, closed: true }))).toMatchObject({ key: "writing", action: { label: "Withdraw" } });
  });
  it("points every action at a real app route", () => {
    const patterns = APP_ROUTES.map((r) => new RegExp(`^${r.replace(/\[[^\]]+\]/g, "[^/]+")}$`));
    const cases: Partial<GuideSnapshot>[] = [
      {}, { missingFactKeys: ["a"] }, { unconfirmedRuleFacts: 1 }, { reviewApproved: false }, { decision: null }, { decision: "ineligible" }, { disclosureReviewed: false },
      { profileState: "ready" }, { brief: { state: "stale", recommendation: null } }, { openEvidence: 1 }, { signoffs: { objectives: true, budget: true, professional: "none" } },
      { closed: true, brief: { state: "ready", recommendation: "decline" } },
    ];
    let n = 0;
    for (const c of cases) for (const x of guideFor(snap(c))) if (x.action) { n++; expect(patterns.some((p) => p.test(x.action!.href)), x.action.href).toBe(true); }
    expect(n).toBeGreaterThan(20);
    expect(step(snap({ reviewApproved: false }), "rules").action?.href).toBe("/clients/7/grants/9/requirements");
    expect(step(snap({ profileState: "ready" }), "research").action?.href).toBe("/clients/7/grants/9/research");
  });
  it("states on every actionable step after eligibility that only Decline is possible when the grant is closed", () => {
    const g = guideFor(snap({ closed: true, signoffs: { objectives: false, budget: false, professional: "none" } }));
    const after = g.slice(g.findIndex((x) => x.key === "eligibility") + 1).filter((x) => x.action);
    expect(after.length).toBeGreaterThan(5);
    for (const x of after) expect(x.why, x.key).toContain("Only Decline is possible now.");
    for (const x of guideFor(snap())) expect(x.why).not.toContain("Only Decline");
  });
});

// T51-d I-4 (spec §15.4: the guide moves back to the step to redo): an approved brief moved back to strategy work reopens the brief step
describe("an approved brief moved back to strategy work", () => {
  it("makes the brief step current with Build the brief again; the decide step is not reopened", () => {
    const back = snap({ stage: "strategy_in_progress" });
    expect(nextStep(back)).toMatchObject({ key: "brief", state: "current", action: { label: BRIEF_AGAIN_LABEL } });
    expect(step(back, "decide").state).toBe("upcoming");
    expect(cur(back).map((x) => x.key)).toEqual(["brief"]);
  });
  it("leaves an approved brief at strategy_approval or after it done", () => {
    for (const stage of ["strategy_approval", "drafting"]) expect(step(snap({ stage }), "brief").state, stage).toBe("done");
  });
});

// Phase 5 bridge B6 (B6-c): something the brief rests on changed while the application is being written (drafting, internal review, on the platform)
describe("guideFor while the application is being written (B6)", () => {
  const WRITING = ["drafting", "internal_review"] as const;
  const stale = { state: "stale", recommendation: null } as const;
  const NEXT = "Next: the strategy brief, then the new research.";
  const judge = { words: "The project must be in a rural area: not settled yet. Next: Confirm the judgement again.", who: "you" as const,
    action: { label: "Confirm the judgement again", href: `${BASE}#judge-80` } };
  it("eligibility comes first when the decision needs verification, then the brief, whose reason is the true one (M3)", () => {
    for (const stage of WRITING) {
      const s = snap({ stage, decision: "needs_verification", brief: stale, check: { queued: false, outdated: true, needs: {} } });
      expect(nextStep(s)?.key, stage).toBe("eligibility");
      expect(cur(s)).toHaveLength(1);
      expect(step(s, "brief").state).toBe("upcoming");
    }
    const eligible = snap({ stage: "drafting", brief: stale });
    expect(nextStep(eligible)).toMatchObject({
      key: "brief", action: { label: BRIEF_AGAIN_LABEL, href: `${BASE}/strategy` },
      why: "Something the brief rests on changed while the application was being written. Build the brief again and have it approved. Next: take the new research on the Writing page.",
    });
    expect(nextStep({ ...eligible, staleReason: "The funder research changed." })?.why)
      .toBe("Something the brief rests on changed while the application was being written: the funder research changed. Build the brief again and have it approved. Next: take the new research on the Writing page.");
  });
  // fix round 1 (I2): the step leads somewhere that ends it
  it("Check eligibility again is the step only when a new check can answer differently and none is queued", () => {
    for (const stage of WRITING) {
      const s = snap({ stage, decision: "needs_verification", brief: stale, missingFactKeys: ["state"], unconfirmedRuleFacts: 1, check: { queued: false, outdated: true, needs: {} } });
      expect(nextStep(s), stage).toMatchObject({ key: "eligibility", title: "Check eligibility again", who: "you", action: { label: "Check eligibility again", href: BASE },
        why: `Something the decision rests on changed after the latest check, so check eligibility again. ${NEXT}` });
      expect(cur(s)).toHaveLength(1); // never the profile or the documents on what an outdated check listed
    }
  });
  it("while a check is queued or running the step says so, whatever the latest one lists, and before a brief the database would refuse (GR058)", () => {
    for (const stage of WRITING) {
      for (const over of [{ decision: "needs_verification" as const, missingFactKeys: ["state"] }, { decision: "eligible" as const, brief: stale },
        { decision: "eligible" as const, brief: { state: "approved", recommendation: "investigate" } as const }]) {
        const s = snap({ stage, ...over, check: { queued: true, outdated: false, needs: { profile: judge } } });
        expect(nextStep(s), JSON.stringify(over)).toMatchObject({ key: "eligibility", title: "Eligibility is being checked again", who: null, action: null, blockedBy: null,
          why: "Something the decision rests on changed, so eligibility is being checked again by itself. It takes about a minute: open this page again then." });
        expect(cur(s)).toHaveLength(1);
      }
    }
    // a check that waits while nothing rests on its answer changes nothing
    expect(nextStep(snap({ stage: "drafting", check: { queued: true, outdated: false, needs: {} } }))).toBeNull();
  });
  it("what only a person settles is the step, with who does it and the place it is done", () => {
    for (const stage of WRITING) {
      const s = snap({ stage, decision: "needs_verification", brief: stale, check: { queued: false, outdated: false, needs: { eligibility: judge } } });
      expect(nextStep(s), stage).toMatchObject({ key: "eligibility", title: "Settle what the eligibility check lists", who: "you", action: judge.action,
        why: `${judge.words} Eligibility is checked again by itself after that. ${NEXT}` });
    }
    const admin = { ...judge, who: "owner_or_admin" as const };
    expect(nextStep(snap({ stage: "drafting", decision: "needs_verification", check: { queued: false, outdated: false, needs: { eligibility: admin } } }))?.who).toBe("owner_or_admin");
    // nothing named: the findings themselves
    expect(nextStep(snap({ stage: "drafting", decision: "needs_verification", check: { queued: false, outdated: false, needs: {} } }))).toMatchObject({
      key: "eligibility", title: "Settle what the eligibility check lists", who: "you", action: { label: "See what the check lists", href: `${BASE}#findings-heading` } });
  });
  // fix round 3 (I-A): the grant's record that is not current, while it is written
  it("a record being read again by itself is the step, with nothing to press and no one named", () => {
    // fix round 4 (review-fix3.md m-1): a record read again unchanged queues no check, so the step says to press it, never that it runs by itself
    const reading = { title: "The grant's record is being read again", who: null, action: null, then: "Then check eligibility again on this page.",
      words: "The grant's record is being read again from Grants.gov by itself. It takes about a minute: open this page again then." };
    for (const stage of WRITING) {
      expect(nextStep(snap({ stage, decision: "needs_verification", brief: stale, check: { queued: false, outdated: false, needs: { eligibility: reading } } })), stage).toMatchObject({
        key: "eligibility", title: reading.title, who: null, action: null, why: `${reading.words} Then check eligibility again on this page.` });
    }
  });
  it("a grant its source no longer lists: the one step is Withdraw, for an owner or admin, whatever else is missing", () => {
    const gone = { title: "The grant is no longer listed", who: "owner_or_admin" as const, action: { label: "Withdraw", href: BASE }, only: true as const,
      words: "Grants.gov no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client." };
    for (const stage of WRITING) {
      expect(guideFor(snap({ stage, decision: "needs_verification", brief: stale, missingFactKeys: ["state"], unconfirmedRuleFacts: 1,
        check: { queued: false, outdated: false, needs: { eligibility: gone } } })), stage).toEqual([{ key: "eligibility", title: gone.title, why: gone.words, state: "current",
        who: "owner_or_admin", action: gone.action, blockedBy: null }]);
    }
    // a check that waits or would answer differently comes first, as for any finding
    expect(nextStep(snap({ stage: "drafting", decision: "needs_verification", check: { queued: true, outdated: false, needs: { eligibility: gone } } }))?.title)
      .toBe("Eligibility is being checked again");
    // test data is never decided Eligible and is written to the end: no source step
    expect(guideFor(snap({ stage: "drafting", decision: "needs_verification", testData: true, check: { queued: false, outdated: false, needs: { eligibility: gone } } }))
      .some((s) => s.title === gone.title)).toBe(false);
  });
  it("a missing fact and a fact to confirm keep their own steps, with the place the finding links", () => {
    const fill = { words: "Located in Texas: State is missing. Next: Add State to the customer's profile.", who: "you" as const,
      action: { label: "Add in Organization", href: "/clients/7/grants/customers/3/onboarding/organization" } };
    const confirm = { words: "Located in Texas: not settled yet. Next: Confirm this fact.", who: "you" as const,
      action: { label: "Confirm in Evidence", href: "/clients/7/grants/customers/3/evidence" } };
    const base = { stage: "drafting", decision: "needs_verification" as const, brief: stale };
    expect(nextStep(snap({ ...base, missingFactKeys: ["state"], check: { queued: false, outdated: false, needs: { profile: fill, documents: confirm } } })))
      .toMatchObject({ key: "profile", title: "Complete the customer profile", action: fill.action, why: `${fill.words} Eligibility is checked again by itself after that. ${NEXT}` });
    expect(nextStep(snap({ ...base, unconfirmedRuleFacts: 1, check: { queued: false, outdated: false, needs: { documents: confirm } } })))
      .toMatchObject({ key: "documents", title: "Add documents and confirm facts", action: confirm.action });
  });
  // fix round 1 (I1): nothing but Withdraw is left on a closed grant (GR006 refuses the check and the brief)
  it("a closed grant while the application is written: the one step is Withdraw, whatever is stale or undecided", () => {
    for (const stage of WRITING) {
      for (const over of [{}, { brief: stale }, { decision: "needs_verification" as const }, { decision: "ineligible" as const },
        { decision: "needs_verification" as const, brief: stale, check: { queued: true, outdated: true, needs: {} } },
        { brief: { state: "approved", recommendation: "investigate" } as const }]) {
        expect(guideFor(snap({ stage, closed: true, ...over })), `${stage} ${JSON.stringify(over)}`).toEqual([{ key: "writing", title: "Not ready for writing", state: "current", who: "you",
          why: "The grant is closed. Withdraw the application and tell the client.", action: { label: "Withdraw", href: BASE }, blockedBy: null }]);
      }
    }
    expect(guideFor(snap({ stage: "drafting", closed: true, outside: true })).length).toBeGreaterThan(1); // the outside track has its own steps
    expect(guideFor(snap({ stage: "drafting", closed: true, testData: true })).length).toBeGreaterThan(1); // test data is written to the end, whatever its dates
  });
  it("B6-f: a brief approved again as Investigate further makes the brief the step to do, never a dead end; Decline keeps Withdraw", () => {
    for (const stage of WRITING) {
      const s = snap({ stage, brief: { state: "approved", recommendation: "investigate" } });
      expect(nextStep(s), stage).toMatchObject({
        key: "brief", action: { label: BRIEF_AGAIN_LABEL, href: `${BASE}/strategy` },
        why: "The brief was approved as Investigate further. Settle what it lists, build it again and have it approved as Proceed. Next: take the new research on the Writing page.",
      });
      expect(nextStep(snap({ stage, brief: { state: "approved", recommendation: "decline" } }))).toMatchObject({ key: "writing", action: { label: "Withdraw" } });
    }
    expect(step(snap({ stage: "drafting", testData: true, brief: { state: "approved", recommendation: "investigate" } }), "brief").state).toBe("done"); // test data is never Proceed
    expect(step(snap({ brief: { state: "approved", recommendation: "investigate" } }), "brief").state).toBe("done"); // at strategy approval, as before
  });
  it("an ineligible decision keeps its one step, Withdraw, and says what else can be true; the check again only when it can answer differently", () => {
    for (const stage of WRITING) {
      const g = guideFor(snap({ stage, decision: "ineligible" }));
      expect(g, stage).toHaveLength(1);
      expect(g[0]).toMatchObject({
        key: "eligibility", title: "This customer no longer meets a hard rule", state: "current", action: { label: "Withdraw", href: BASE },
        why: "A hard rule of this grant is not met, so the writing cannot go on. If a fact is wrong, correct it on the customer's profile: eligibility is checked again by itself. If it is right, withdraw the application and tell the client.",
      });
      const again = guideFor(snap({ stage, decision: "ineligible", check: { queued: false, outdated: true, needs: {} } }));
      expect(again).toHaveLength(1);
      expect(again[0]).toMatchObject({ key: "eligibility", title: "Check eligibility again", action: { label: "Check eligibility again", href: BASE } });
      const running = guideFor(snap({ stage, decision: "ineligible", check: { queued: true, outdated: true, needs: {} } }));
      expect(running).toHaveLength(1);
      expect(running[0]).toMatchObject({ key: "eligibility", title: "Eligibility is being checked again", action: null });
    }
  });
  it("changes nothing at strategy approval, on the outside track, for test data (never decided Eligible, GR047), or with a decision in force", () => {
    expect(step(snap({ decision: "needs_verification" }), "eligibility").state).toBe("done");
    expect(step(snap({ stage: "drafting", decision: "needs_verification", outside: true }), "eligibility").state).toBe("done");
    expect(step(snap({ stage: "drafting", decision: "needs_verification", testData: true }), "eligibility").state).toBe("done");
    expect(step(snap({ stage: "drafting" }), "eligibility")).toMatchObject({ state: "done", title: "Check eligibility" });
    expect(guideFor(snap({ stage: "drafting", decision: "ineligible", outside: true }))[0]!.action?.label).toBe("Withdraw");
    expect(step(snap({ brief: { state: "stale", recommendation: null } }), "brief").why).toBe("Puts the funder's rules next to the customer's verified facts.");
  });
});

// B6-d (fix round 1, M3, M8): the note after the release
describe("changedAfterRelease and noteStage", () => {
  it("says what changed in the Strategy page's words, and the way back of each stage", () => {
    expect(changedAfterRelease("client_review", "The eligibility decision changed to Needs verification."))
      .toBe("Something the brief rests on changed after the client package was made: the eligibility decision changed to Needs verification. If it matters, send the writing back to drafting.");
    expect(changedAfterRelease("ready_to_submit", null))
      .toBe("Something the brief rests on changed after the client package was made. If it matters, withdraw the version first, then send the writing back to drafting.");
  });
  it("shows at client review and ready to submit only, on the platform track, and never beside an ineligible decision's one step", () => {
    for (const stage of ["client_review", "ready_to_submit"]) {
      expect(noteStage({ stage, decision: "eligible" })).toBe(stage);
      expect(noteStage({ stage, decision: "needs_verification", outside: false })).toBe(stage);
      expect(noteStage({ stage, decision: "eligible", outside: true })).toBeNull();
      expect(noteStage({ stage, decision: "ineligible" })).toBeNull();
    }
    for (const stage of ["drafting", "internal_review", "submitted", "awarded", "declined", "withdrawn"]) expect(noteStage({ stage, decision: "eligible" }), stage).toBeNull();
  });
});

describe("packetBlock", () => {
  it("returns each of the nine values for the state that causes it", () => {
    const b = (o: Partial<GuideSnapshot>) => packetBlock(snap(o));
    expect(packetBlock(ready)).toBeNull();
    expect(b({ decision: "ineligible" })).toBe("not_eligible");
    expect(b({ decision: null })).toBe("not_eligible");
    expect(b({ decision: "needs_verification" })).toBe("not_eligible");
    expect(b({ closed: true })).toBe("grant_closed");
    expect(b({ profileState: "ready" })).toBe("profile_not_approved");
    expect(b({ brief: { state: "none", recommendation: null } })).toBe("brief_missing");
    expect(b({ brief: { state: "ready", recommendation: "proceed" } })).toBe("brief_not_approved");
    expect(b({ brief: { state: "stale", recommendation: "proceed" } })).toBe("brief_stale");
    expect(b({ brief: { state: "approved", recommendation: "investigate" } })).toBe("recommendation_not_proceed");
    expect(b({ disclosureReviewed: false })).toBe("disclosure_missing");
    expect(b({ testData: true })).toBe("test_data");
  });
  // ruling T51-b (the T33 carry), T51-d M-8: an approved brief is in force only from strategy_approval to ready_to_submit (an allow-list, so a
  // withdrawn, declined, awarded or submitted application fails closed)
  it("reads an approved Proceed brief outside strategy_approval to ready_to_submit as not approved", () => {
    for (const stage of ["discovered", "eligibility_review", "client_information_needed", "strategy_in_progress", "submitted", "awarded", "declined", "withdrawn"]) {
      expect(packetBlock(snap({ stage })), stage).toBe("brief_not_approved");
    }
    for (const stage of ["strategy_approval", "drafting", "internal_review", "client_review", "ready_to_submit"]) expect(packetBlock(snap({ stage })), stage).toBeNull();
    expect(packetBlock(snap({ stage: "strategy_in_progress", brief: { state: "stale", recommendation: "proceed" } }))).toBe("brief_stale");
  });
  it("needs no disclosure when the grant may not cover our services", () => {
    expect(packetBlock(snap({ mayCoverServices: false, disclosureReviewed: false }))).toBeNull();
  });
  // ruling T41-a: test data is never decided Eligible (GR047), so test_data comes first or it could never be reached (spec §17.1, §19 3E)
  it("takes test_data first, then the first failing condition in type order", () => {
    expect(packetBlock(snap({ decision: "ineligible", closed: true, testData: true }))).toBe("test_data");
    expect(packetBlock(snap({ decision: "needs_verification", testData: true }))).toBe("test_data");
    expect(packetBlock(snap({ decision: "ineligible", closed: true }))).toBe("not_eligible");
    expect(packetBlock(snap({ closed: true, profileState: "none" }))).toBe("grant_closed");
    expect(packetBlock(snap({ disclosureReviewed: false, testData: true }))).toBe("test_data");
  });
});
