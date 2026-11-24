// The route (spec §17.0, F1-6a): six phases over the stages of both funding pipelines, the phase a file is in from its records first
// (§13.3), the client's five stops and the open-or-folded rule. Pure: the deal page, the portal (F1-5) and the application (F1-4) read
// it; F1-2c's parity test imports PHASE_STAGES read-only against its SQL twin, private.funding_phase.
import { CLOSED_STATUSES } from "./deal-facts";
import { OFF_LINK_STATUSES } from "./offers";

export const PHASES = ["apply", "documents", "review", "lenders", "offers", "funded"] as const;
export type Phase = (typeof PHASES)[number];
export const PHASE_NAMES: Record<Phase, string> = { apply: "Apply", documents: "Documents", review: "Review", lenders: "Lenders", offers: "Offers", funded: "Funded" };
// F2-K (C586) and F2-L (C587): on the deal page the sixth phase reads Closing until `funded`, then Funded. The phase's own name, route
// and move button pass "Mark funded is done, or the file is lost" (F2-M); the header's whereWords pass Mark funded only.
export const phaseName = (phase: Phase, funded: boolean): string => (phase === "funded" && !funded ? "Closing" : PHASE_NAMES[phase]);

// Every open or won stage is in exactly one phase; lost stages (three per pipeline, and Did not finish) are in none (M4).
export const PHASE_STAGES = {
  business_funding: {
    apply: ["new_application", "pre_qualified"],
    documents: ["docs_needed", "docs_complete"],
    review: ["in_review"],
    lenders: ["matching", "submitted"],
    offers: ["decisions_in", "offer_accepted"],
    funded: ["closing", "funded"],
  },
  personal_funding: {
    apply: ["new_application", "pre_qualified"],
    documents: ["docs_needed"],
    review: ["readiness_review"],
    lenders: ["soft_pull_shopping", "client_confirmed", "applied"],
    offers: ["decisions_in"],
    funded: ["funded"],
  },
} as const satisfies Record<string, Record<Phase, readonly string[]>>;
export type RoutePipeline = keyof typeof PHASE_STAGES;
export const isRoutePipeline = (key: string): key is RoutePipeline => Object.hasOwn(PHASE_STAGES, key);

export function stagePhase(pipeline: string, stage: string): Phase | null {
  if (!isRoutePipeline(pipeline)) return null;
  const stages: Record<Phase, readonly string[]> = PHASE_STAGES[pipeline];
  return PHASES.find((p) => stages[p].includes(stage)) ?? null;
}

// What a file's records prove (§13.3), from today's data: Mark funded, an accepted offer or submission, an offer published to the client,
// a submission sent, every item on the link accepted, the application authorization given; `lost` is a lost stage.
export type FileRecords = {
  lost: boolean;
  markedFunded: boolean;
  accepted: boolean;
  offerPublished: boolean;
  submissionSent: boolean;
  itemsAccepted: boolean;
  applicationSigned: boolean;
};
export type ClientStatus = "lost" | "funded" | "closing" | "offers" | "lenders" | "documents_done" | "apply_done" | "stage";

// The furthest row the records prove wins; none of them, the stage's phase (`fileStagePhase`), and with no stage phase either, Apply.
// `done`: that phase's work is complete (Apply signed, every item accepted, funded), which the client's titles say ("We have your
// application"). Only a lost stage is lost, and it wins over everything (fix round 1, EN654 (e): a stage the map does not name is never
// "closed").
export function clientPhase(r: FileRecords, stage: Phase | null): { status: ClientStatus; phase: Phase | null; done: boolean } {
  const rows: [boolean, Exclude<ClientStatus, "lost" | "stage">, Phase, boolean][] = [
    [r.markedFunded, "funded", "funded", true],
    [r.accepted, "closing", "funded", false],
    [r.offerPublished, "offers", "offers", false],
    [r.submissionSent, "lenders", "lenders", false],
    [r.itemsAccepted, "documents_done", "documents", true],
    [r.applicationSigned, "apply_done", "apply", true],
  ];
  if (r.lost) return { status: "lost", phase: null, done: false };
  const row = rows.find(([proved]) => proved);
  if (row) return { status: row[1], phase: row[2], done: row[3] };
  return { status: "stage", phase: stage ?? "apply", done: false };
}

const at = (p: Phase) => PHASES.indexOf(p);

// The phase of a file's stage, also for a stage a client added to a funding pipeline (fix round 1, EN654 (e)): a lost stage has none; a
// stage the map names keeps its phase; another won stage is Funded; another open stage takes the phase of the nearest stage before it
// that the map names (`order`: the pipeline's stages in order), else Apply.
export function fileStagePhase(pipeline: string, key: string, kind: string, order: readonly { key: string; kind: string }[]): Phase | null {
  if (kind === "lost") return null;
  const known = stagePhase(pipeline, key);
  if (known !== null) return known;
  if (kind === "won") return "funded";
  const before = order.slice(0, Math.max(0, order.findIndex((s) => s.key === key)));
  return before.map((s) => stagePhase(pipeline, s.key)).findLast((p) => p !== null) ?? "apply";
}

// F2-J (ruling EN941, 5): one rule for the header's stage button and the headline, so they never disagree. The button moves the file to the
// phase of the headline's step (its first open stage after the file's own): Send the application is Apply's, Package for a lender is
// Lenders', the move once the client chose (step 6) is Closing's. A step of no phase (a call, an email, an ask) is the route's phase now
// (`current`). When the stage already sits at or past that phase, the button moves to the stage right after its own (`next`). F2-L
// (C587): before the client chose (`chosen`), never to a Closing stage, as the headline asks for that move only after a choice. F2-M
// (EN956 1, EN958): nor to Offer Accepted or any stage after it, whose record (the choice) is not there either. A choice moves the route
// to Closing, not the stage, so the button then offers Closing; Offer Accepted is reached by hand through the Move form.
const STEP_PHASES: Partial<Record<string, Phase>> = {
  application: "apply", documents: "documents", review: "review", lenders: "lenders", offers: "offers", move: "funded", mark_funded: "funded",
};
export function moveTarget<S extends { key: string; kind: string }>(
  step: string | undefined, current: Phase | null, pipeline: string, stage: string | null, order: readonly S[], next: S | null, chosen: boolean,
): S | null {
  const phase = (step !== undefined && Object.hasOwn(STEP_PHASES, step) ? STEP_PHASES[step] : undefined) ?? current;
  const from = order.findIndex((s) => s.key === stage);
  const target = phase === null ? next : (order.find((s, i) => i > from && s.kind === "open" && fileStagePhase(pipeline, s.key, s.kind, order) === phase) ?? next);
  const accepted = order.findIndex((s) => s.key === "offer_accepted");
  const atOrAfterAccepted = (t: S) => accepted >= 0 && order.findIndex((s) => s.key === t.key) >= accepted;
  return target && !chosen && (atOrAfterAccepted(target) || fileStagePhase(pipeline, target.key, target.kind, order) === "funded") ? null : target;
}

// The board's columns under the route (UI-1, EN858): the stages in order, in runs of one phase each (fileStagePhase, so a stage a client
// added sits with the stage before it), each run named by its phase; the lost stages, in none, under "Lost". null: not a route pipeline.
export function phaseGroups<S extends { key: string; kind: string }>(pipeline: string, stages: readonly S[]): { phase: Phase | null; name: string; stages: S[] }[] | null {
  if (!isRoutePipeline(pipeline)) return null;
  const groups: { phase: Phase | null; name: string; stages: S[] }[] = [];
  for (const stage of stages) {
    const phase = fileStagePhase(pipeline, stage.key, stage.kind, stages);
    const last = groups.at(-1);
    if (last && last.phase === phase) last.stages.push(stage);
    else groups.push({ phase, name: phase ? PHASE_NAMES[phase] : "Lost", stages: [stage] });
  }
  return groups;
}

// Where a file sits in words (UI-1): the phase first, the stage as its detail ("Apply · New Application"); a stage named as its phase once
// ("Funded", fix round 1, EN860 M3); a lost stage by its own name. `funded`: as phaseName's (the move button passes "Mark funded is done, or the file is lost", F2-M).
export const stageWords = (phase: Phase | null, stage: string, funded: boolean): string => {
  if (phase === null) return stage;
  const name = phaseName(phase, funded);
  return name.toLowerCase() === stage.trim().toLowerCase() ? name : `${name} · ${stage}`;
};

// The funding deal header's words (fix round 1, EN860 I1): the phase the route marks Now (`current`, dealPhase) leads; the stage is its
// detail, "stage still …" when the records moved the file past the stage's own phase (`stagePhase`), left out when named as the phase. A
// lost file (no current phase) says its stage alone. F2-K (C586): before Mark funded (`funded`), the Funded phase reads Closing, so the
// header never says Funded while nothing is funded.
export function whereWords(current: Phase | null, stagePhase: Phase | null, stage: string, funded: boolean): { phase: string | null; detail: string | null } {
  if (current === null) return { phase: null, detail: stage };
  const name = phaseName(current, funded);
  if (stagePhase !== current) return { phase: name, detail: `stage still ${stage}` };
  return { phase: name, detail: name.toLowerCase() === stage.trim().toLowerCase() ? null : stage };
}

// The deal page's current phase: the records first, a phase they prove done handing over to the next one; a stage the staff moved further
// on wins, so a phase they work in is never ahead of the route (the stage rail above still shows the stage itself). null: lost. `stage`
// null: no phase from the stage, so the records alone.
export function dealPhase(r: FileRecords, stage: Phase | null): Phase | null {
  const { phase, done } = clientPhase(r, stage);
  if (phase === null) return null;
  const records = done && phase !== "funded" ? PHASES[at(phase) + 1]! : phase;
  return stage !== null && at(stage) > at(records) ? stage : records;
}

// The client's five stops (portal and application): Review is the team's, so the client never sees it.
export const CLIENT_STOPS: readonly { phases: readonly Phase[] }[] = [
  { phases: ["apply"] },
  { phases: ["documents", "review"] },
  { phases: ["lenders"] },
  { phases: ["offers"] },
  { phases: ["funded"] },
];
export const clientStop = (phase: Phase): number => CLIENT_STOPS.findIndex((s) => s.phases.includes(phase));
// `lenders`: the submissions sent; never "With 0 lenders".
export const clientStopWords = (lenders: number): string[] => [
  "You applied",
  "Documents in",
  lenders > 0 ? `With ${lenders} ${lenders === 1 ? "lender" : "lenders"}` : "With lenders",
  "Offers",
  "Funding",
];

// ---------------------------------------------------------------- open or folded

// A submission still waiting on its lender's answer, or packaged and not yet sent: a person has the next move.
const NO_ANSWER: readonly string[] = ["packaged", "submitted", "acknowledged", "in_underwriting"];

export type Needs = Partial<Record<Phase, boolean>>;

// What still needs a person in each phase, from today's records: a received file not yet accepted (Documents); a submission with no answer
// or not yet sent, or an open condition (Lenders); an offer recorded but not on the client's link (Offers). Review's numbers to confirm and
// Funded's conditions to fund come with the reader and the conditions (F1-6b). F2-K (C586): once the client chose an offer (`chosen`), a
// lender still to answer, or a package not sent, needs nobody; an open condition on a lender's row still does.
export function phaseNeeds(r: {
  requests: { status: string }[];
  submissions: { status: string; stips: { status: string }[]; offers: { published: boolean }[] }[];
  chosen?: boolean;
}): Record<Phase, boolean> {
  return {
    apply: false,
    documents: r.requests.some((q) => q.status === "received"),
    review: false,
    lenders: r.submissions.some((s) => (!r.chosen && NO_ANSWER.includes(s.status)) || (!CLOSED_STATUSES.includes(s.status) && s.stips.some((t) => t.status !== "cleared"))),
    offers: r.submissions.some((s) => !OFF_LINK_STATUSES.includes(s.status) && s.offers.some((o) => !o.published)),
    funded: false,
  };
}

// done: a tick, the records prove the phase; passed: behind the current one with no record proving it (a grey ring with its number,
// fix round 1, EN654 (a)); current: its number in a brass ring; needs: an amber ring; later: a dashed ring; closed: a lost file's stop.
export type StopState = "done" | "current" | "needs" | "later" | "closed" | "passed";

// The current phase is open. Any other phase that holds something for a person is open and "needs you": behind it as §17.0 says, and
// ahead of it too, so no work waits out of reach (an offer recorded while the file is still in Lenders). Otherwise a phase folds to one
// line: done behind the current one when its records prove it (`proved`), else passed. A funded file's Funded stop is done. A lost file
// has no current stop; every stop is closed and folded.
export function routeStops(current: Phase | null, needs: Needs, proved: Needs): { phase: Phase; state: StopState; open: boolean }[] {
  return PHASES.map((phase) => {
    if (current === null) return { phase, state: "closed", open: false };
    if (phase === current) return { phase, state: phase === "funded" && proved.funded ? "done" : "current", open: true };
    if (needs[phase]) return { phase, state: "needs", open: true };
    return { phase, state: at(phase) > at(current) ? "later" : proved[phase] ? "done" : "passed", open: false };
  });
}
