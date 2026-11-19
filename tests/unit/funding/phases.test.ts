import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  CLIENT_STOPS, clientPhase, clientStop, clientStopWords, dealPhase, type FileRecords, fileStagePhase, type Phase, phaseGroups, PHASE_STAGES, phaseNeeds, PHASES,
  routeStops, stagePhase, stageWords, whereWords,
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
      // business_funding also has Did not finish (F1-2a)
      expect(stages.filter((s) => s.kind === "lost")).toHaveLength(key === "business_funding" ? 4 : 3);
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

  // fix round 1 (EN654 (e), review I7): no phase from the stage is never "closed"; only a lost stage is
  test("no phase from the stage: the records' phase, else Apply, never lost", () => {
    expect(clientPhase(none, null)).toEqual({ status: "stage", phase: "apply", done: false });
    expect(clientPhase({ ...none, submissionSent: true }, null)).toEqual({ status: "lenders", phase: "lenders", done: false });
    expect(dealPhase({ ...none, offerPublished: true }, null)).toBe("offers");
    expect(dealPhase(none, null)).toBe("apply");
  });
});

// fix round 1 (EN654 (e), review I7): a stage a client added to a funding pipeline
describe("fileStagePhase: the phase of a stage the map does not name", () => {
  const order = pipeline("business_funding").map(({ key, kind }) => ({ key, kind }));
  const withStage = (after: string, key: string, kind: Stage["kind"]) => {
    const at = order.findIndex((s) => s.key === after);
    return [...order.slice(0, at + 1), { key, kind }, ...order.slice(at + 1)];
  };
  test("a known stage keeps its phase; a lost stage has none", () => {
    expect(fileStagePhase("business_funding", "matching", "open", order)).toBe("lenders");
    expect(fileStagePhase("business_funding", "changed_mind", "lost", order)).toBeNull();
    expect(fileStagePhase("business_funding", "did_not_finish", "lost", withStage("funded", "did_not_finish", "lost"))).toBeNull();
  });
  test("an unknown open stage takes the phase of the nearest known stage before it", () => {
    expect(fileStagePhase("business_funding", "waiting_on_bank", "open", withStage("submitted", "waiting_on_bank", "open"))).toBe("lenders");
    expect(fileStagePhase("business_funding", "intro_call", "open", [{ key: "intro_call", kind: "open" }, ...order])).toBe("apply");
  });
  test("an unknown won stage is Funded; an unknown lost stage has none", () => {
    expect(fileStagePhase("business_funding", "paid_out", "won", withStage("funded", "paid_out", "won"))).toBe("funded");
    expect(fileStagePhase("business_funding", "won_early", "won", [{ key: "won_early", kind: "won" }, ...order])).toBe("funded"); // wherever it sits
    expect(fileStagePhase("business_funding", "ghosted", "lost", withStage("funded", "ghosted", "lost"))).toBeNull();
  });
});

// UI-1 (EN858): one vocabulary for a funding file, the six phases leading and the stages as their detail
describe("phaseGroups: the board's columns under their phase", () => {
  const order = pipeline("business_funding");
  const names = (key: string, stages: readonly { key: string; kind: string }[]) => phaseGroups(key, stages)?.map((g) => [g.name, g.stages.map((s) => s.key)]);
  test("business funding: each phase over its stages, in order; the lost stages last, under Lost", () => {
    expect(names("business_funding", order)).toEqual([
      ["Apply", ["new_application", "pre_qualified"]],
      ["Documents", ["docs_needed", "docs_complete"]],
      ["Review", ["in_review"]],
      ["Lenders", ["matching", "submitted"]],
      ["Offers", ["decisions_in", "offer_accepted"]],
      ["Funded", ["closing", "funded"]],
      ["Lost", ["declined_by_all", "changed_mind", "not_qualified", "did_not_finish"]],
    ]);
  });
  test("personal funding, and a stage the client added takes the phase of the stage before it", () => {
    expect(names("personal_funding", pipeline("personal_funding"))?.map(([name]) => name)).toEqual(["Apply", "Documents", "Review", "Lenders", "Offers", "Funded", "Lost"]);
    const added = [...order.slice(0, 7), { key: "waiting_on_bank", name: "Waiting on bank", kind: "open" as const }, ...order.slice(7)];
    expect(names("business_funding", added)?.[3]).toEqual(["Lenders", ["matching", "submitted", "waiting_on_bank"]]);
  });
  test("each group keeps the stages it was given (the board's own rows)", () => {
    const stages = order.map((s, i) => ({ ...s, id: i + 1 }));
    expect(phaseGroups("business_funding", stages)?.[0]?.stages).toEqual([stages[0], stages[1]]);
    expect(phaseGroups("business_funding", [])).toEqual([]);
  });
  test("any other pipeline has no phases", () => {
    expect(phaseGroups("sales", order)).toBeNull();
    expect(phaseGroups("business_credit", pipeline("business_credit"))).toBeNull();
  });
});

// fix round 1 (EN860, I1, M3): the header leads with the route's current phase (from the records); the stage is its detail, said as
// "stage still …" when the records moved the file past the stage's phase; a stage named as its phase is not said twice
describe("whereWords: the deal header's phase and stage", () => {
  test("the route's phase first; the stage as detail, or still behind it", () => {
    expect(whereWords("apply", "apply", "New Application", false)).toEqual({ phase: "Apply", detail: "New Application" });
    expect(whereWords("documents", "apply", "New Application", false)).toEqual({ phase: "Documents", detail: "stage still New Application" });
    expect(whereWords("funded", "funded", "Funded", true)).toEqual({ phase: "Funded", detail: null });
    expect(whereWords("review", "review", "In Review", false)).toEqual({ phase: "Review", detail: "In Review" });
    expect(whereWords(null, null, "Changed Mind", false)).toEqual({ phase: null, detail: "Changed Mind" });
  });
  test("stageWords drops a stage named as its phase", () => {
    expect(stageWords("funded", "Funded", true)).toBe("Funded");
    expect(stageWords("funded", "Closing", false)).toBe("Closing"); // F2-L (C587): the phase reads Closing until Mark funded
  });
});

describe("stageWords: the phase first, the stage as detail", () => {
  test("a stage in a phase, and a lost stage by its own name", () => {
    expect(stageWords("apply", "New Application", false)).toBe("Apply · New Application");
    expect(stageWords("documents", "Docs Needed", false)).toBe("Documents · Docs Needed");
    expect(stageWords(null, "Changed Mind", false)).toBe("Changed Mind");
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
  const all: Partial<Record<Phase, boolean>> = { apply: true, documents: true, review: true, lenders: true, offers: true, funded: false };
  const at = (current: Phase | null, needs: Partial<Record<Phase, boolean>> = {}, proved: Partial<Record<Phase, boolean>> = all) =>
    Object.fromEntries(routeStops(current, needs, proved).map((s) => [s.phase, `${s.state}${s.open ? " open" : ""}`]));

  test("the current phase is open; behind it done (proved) and folded; ahead not yet and folded", () => {
    expect(at("lenders")).toEqual({
      apply: "done", documents: "done", review: "done", lenders: "current open", offers: "later", funded: "later",
    });
  });
  // fix round 1 (EN654 (a), review I3): the tick only where the records prove the phase
  test("a phase behind that the records do not prove is passed, folded", () => {
    expect(at("lenders", {}, { documents: true })).toEqual({
      apply: "passed", documents: "done", review: "passed", lenders: "current open", offers: "later", funded: "later",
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
  test("a funded file: Funded is done and open", () => expect(at("funded", {}, { ...all, funded: true }).funded).toBe("done open"));
  test("a lost file: every stop closed and folded, none current", () => {
    expect(Object.values(at(null, { documents: true }))).toEqual(Array(6).fill("closed"));
  });
});
