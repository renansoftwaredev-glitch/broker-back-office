import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  CLIENT_STOPS, clientPhase, clientStop, clientStopWords, dealPhase, type FileRecords, type Phase, PHASE_STAGES, phaseNeeds, PHASES, routeStops,
  stagePhase,
} from "@/lib/funding/phases";

// F1-6a (spec §17.0, §13.3): the route's six phases over both funding pipelines, the client's phase from the records first, the client's
// five stops and the open-or-folded rule.

type Stage = { key: string; name: string; kind: "open" | "won" | "lost" };
const pack = JSON.parse(readFileSync("packs/overlays/funding.json", "utf8")) as { pipelines: { key: string; stages: Stage[] }[] };
const pipeline = (key: string) => pack.pipelines.find((p) => p.key === key)!.stages;

describe("the map", () => {
  for (const key of ["business_funding", "personal_funding"] as const) {
    test(`every open or won stage of ${key} is in exactly one phase, every lost stage in none`, () => {
      const stages = pipeline(key);
      for (const stage of stages) {
        const holding = PHASES.filter((phase) => (PHASE_STAGES[key][phase] as readonly string[]).includes(stage.key));
        expect(holding, stage.key).toHaveLength(stage.kind === "lost" ? 0 : 1);
        expect(stagePhase(key, stage.key), stage.key).toBe(stage.kind === "lost" ? null : holding[0]);
      }
      // the map names no stage the pack does not have
      for (const phase of PHASES) for (const s of PHASE_STAGES[key][phase]) expect(stages.map((x) => x.key), s).toContain(s);
      expect(stages.filter((s) => s.kind === "lost")).toHaveLength(3);
    });
  }

  test("spec §17.0's table, both pipelines", () => {
    expect(PHASE_STAGES.business_funding).toEqual({
      apply: ["new_application", "pre_qualified"],
      documents: ["docs_needed", "docs_complete"],
      review: ["in_review"],
      lenders: ["matching", "submitted"],
      offers: ["decisions_in", "offer_accepted"],
      funded: ["closing", "funded"],
    });
    expect(PHASE_STAGES.personal_funding).toEqual({
      apply: ["new_application", "pre_qualified"],
      documents: ["docs_needed"],
      review: ["readiness_review"],
      lenders: ["soft_pull_shopping", "client_confirmed", "applied"],
      offers: ["decisions_in"],
      funded: ["funded"],
    });
  });

  test("Did not finish, an unknown stage and another pipeline map to none", () => {
    expect(stagePhase("business_funding", "did_not_finish")).toBeNull();
    expect(stagePhase("business_funding", "nope")).toBeNull();
    expect(stagePhase("business_credit", "intake")).toBeNull();
    expect(stagePhase("renewals", "check_due")).toBeNull();
  });
});

const none: FileRecords = { lost: false, markedFunded: false, accepted: false, offerPublished: false, submissionSent: false, itemsAccepted: false, applicationSigned: false };

describe("clientPhase: the records first, the stage as the fallback (§13.3)", () => {
  test("each record row, the furthest winning", () => {
    expect(clientPhase(none, "documents")).toEqual({ status: "stage", phase: "documents", done: false });
    expect(clientPhase({ ...none, applicationSigned: true }, "apply")).toEqual({ status: "apply_done", phase: "apply", done: true });
    expect(clientPhase({ ...none, applicationSigned: true, itemsAccepted: true }, "apply")).toEqual({ status: "documents_done", phase: "documents", done: true });
    expect(clientPhase({ ...none, itemsAccepted: true, submissionSent: true }, "documents")).toEqual({ status: "lenders", phase: "lenders", done: false });
    expect(clientPhase({ ...none, submissionSent: true, offerPublished: true }, "lenders")).toEqual({ status: "offers", phase: "offers", done: false });
    expect(clientPhase({ ...none, offerPublished: true, accepted: true }, "offers")).toEqual({ status: "closing", phase: "funded", done: false });
    expect(clientPhase({ ...none, accepted: true, markedFunded: true }, "funded")).toEqual({ status: "funded", phase: "funded", done: true });
  });

  test("records ahead of the stage win: an offer published while the stage reads Submitted is Offers", () => {
    expect(clientPhase({ ...none, submissionSent: true, offerPublished: true }, "lenders").phase).toBe("offers");
    expect(clientPhase({ ...none, accepted: true }, "apply").phase).toBe("funded");
  });

  test("records behind the stage still win for the client (records first)", () => {
    expect(clientPhase({ ...none, applicationSigned: true }, "lenders")).toEqual({ status: "apply_done", phase: "apply", done: true });
  });

  test("a lost file wins over everything", () => {
    expect(clientPhase({ ...none, lost: true, markedFunded: true, offerPublished: true }, null)).toEqual({ status: "lost", phase: null, done: false });
  });

  test("no record and no phase from the stage (a lost stage): lost", () => {
    expect(clientPhase(none, null)).toEqual({ status: "lost", phase: null, done: false });
  });
});

describe("dealPhase: the deal page's current phase", () => {
  test("a phase the records prove done hands over to the next one", () => {
    expect(dealPhase({ ...none, applicationSigned: true }, "apply")).toBe("documents");
    expect(dealPhase({ ...none, itemsAccepted: true }, "documents")).toBe("review");
  });
  test("records ahead of the stage win", () => expect(dealPhase({ ...none, offerPublished: true }, "lenders")).toBe("offers"));
  test("a stage the staff moved further on wins, so no phase they work in is ahead of the route", () => {
    expect(dealPhase({ ...none, applicationSigned: true }, "lenders")).toBe("lenders");
  });
  test("funded stays on Funded, and a lost file has none", () => {
    expect(dealPhase({ ...none, markedFunded: true }, "funded")).toBe("funded");
    expect(dealPhase({ ...none, lost: true }, "offers")).toBeNull();
  });
});

describe("the client's five stops", () => {
  test("Review is the team's: the client sees it as Documents in", () => {
    expect(CLIENT_STOPS.map((s) => s.phases)).toEqual([["apply"], ["documents", "review"], ["lenders"], ["offers"], ["funded"]]);
    expect(PHASES.map(clientStop)).toEqual([0, 1, 1, 2, 3, 4]);
    expect(clientStopWords(3)).toEqual(["You applied", "Documents in", "With 3 lenders", "Offers", "Funding"]);
    expect(clientStopWords(1)[2]).toBe("With 1 lender");
    expect(clientStopWords(0)[2]).toBe("With lenders"); // never "With 0 lenders"
  });
});

const sub = (s: Partial<{ status: string; sent: boolean; stips: { status: string }[]; offers: { published: boolean }[] }>) => ({
  status: "submitted",
  sent: true,
  stips: [],
  offers: [],
  ...s,
});

describe("what needs a person, per phase (§17.0)", () => {
  test("Documents: a received file not yet accepted", () => {
    expect(phaseNeeds({ requests: [{ status: "received" }], submissions: [] }).documents).toBe(true);
    expect(phaseNeeds({ requests: [{ status: "accepted" }, { status: "needed" }, { status: "replace" }, { status: "done" }], submissions: [] }).documents).toBe(false);
  });
  test("Lenders: a submission with no answer, a package not sent, or an open condition", () => {
    for (const status of ["submitted", "acknowledged", "in_underwriting"]) expect(phaseNeeds({ requests: [], submissions: [sub({ status })] }).lenders, status).toBe(true);
    expect(phaseNeeds({ requests: [], submissions: [sub({ status: "packaged", sent: false })] }).lenders).toBe(true);
    expect(phaseNeeds({ requests: [], submissions: [sub({ status: "offer", stips: [{ status: "asked_of_client" }] })] }).lenders).toBe(true);
    expect(phaseNeeds({ requests: [], submissions: [sub({ status: "offer", stips: [{ status: "cleared" }] })] }).lenders).toBe(false);
    // a declined or withdrawn submission holds nothing more for anyone
    expect(phaseNeeds({ requests: [], submissions: [sub({ status: "declined", stips: [{ status: "requested" }] })] }).lenders).toBe(false);
  });
  test("Offers: an offer recorded but not on the client's link", () => {
    expect(phaseNeeds({ requests: [], submissions: [sub({ status: "offer", offers: [{ published: false }] })] }).offers).toBe(true);
    expect(phaseNeeds({ requests: [], submissions: [sub({ status: "offer", offers: [{ published: true }] })] }).offers).toBe(false);
    expect(phaseNeeds({ requests: [], submissions: [sub({ status: "withdrawn", offers: [{ published: false }] })] }).offers).toBe(false); // off the link
  });
  test("Review and Funded need the reader and the conditions to fund (F1-6b): nothing today", () => {
    const all = phaseNeeds({ requests: [{ status: "received" }], submissions: [sub({ offers: [{ published: false }] })] });
    expect(all.review).toBe(false);
    expect(all.funded).toBe(false);
  });
});

describe("open or folded (§17.0)", () => {
  const at = (current: Phase | null, needs: Partial<Record<Phase, boolean>> = {}, funded = false) =>
    Object.fromEntries(routeStops(current, needs, funded).map((s) => [s.phase, `${s.state}${s.open ? " open" : ""}`]));

  test("the current phase is open; behind it done and folded; ahead not yet and folded", () => {
    expect(at("lenders")).toEqual({
      apply: "done", documents: "done", review: "done", lenders: "current open", offers: "later", funded: "later",
    });
  });
  test("a phase behind that holds something for a person stays open and needs you", () => {
    expect(at("offers", { documents: true, lenders: true })).toEqual({
      apply: "done", documents: "needs open", review: "done", lenders: "needs open", offers: "current open", funded: "later",
    });
  });
  test("a phase ahead that holds something for a person opens too, so no work is out of reach", () => {
    expect(at("lenders", { offers: true }).offers).toBe("needs open");
  });
  test("a funded file: Funded is done and open", () => expect(at("funded", {}, true).funded).toBe("done open"));
  test("a lost file: every stop closed and folded, none current", () => {
    expect(Object.values(at(null, { documents: true }))).toEqual(Array(6).fill("closed"));
  });
});
