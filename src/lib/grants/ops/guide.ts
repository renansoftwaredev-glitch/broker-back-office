import type { GuideStep } from "@/lib/grants/guide/steps";
import { NOT_READY_FOR_WRITING, PACKET_BLOCK_WORDS } from "@/lib/grants/guide/words";
import type { GuideStepView } from "@/lib/grants/writer/guide/steps";
import { WRITER_WORDS } from "@/lib/grants/writer/guide/words";
import type { OpsStep, OpsStepKey } from "./contract";
import { type Stage, writesHere } from "./next-step";
import { OPS_SECTION_WORDS } from "./words";

// Grant platform Phase 5 bridge B2 (contract C-4) and the Phase 4 merge: one application's guide, in one flow with one current step. Pure.
// Phase 3's steps lead. On the platform track Phase 4's writing guide follows as three steps (the writing, our own review, the release), then
// Phase 5's next step (the client's approval, the submission, the decision).
// B2-b: on the outside track the strategy steps do not apply (the database refuses strategy stages there, GR512), so only these stay.
const OUTSIDE_KEEPS = new Set<GuideStep["key"]>(["profile", "documents", "rules", "eligibility", "disclosure"]);
// Phase 5's steps that prepare the application, so they come before the writing
const PREPARES = new Set<OpsStepKey>(["choose_lead", "plan_dates", "build_checklist"]);
// Phase 4's steps 12 to 19 in three; its step 20 stands for Phase 5's work until the release
const WRITING: readonly { key: GuideStep["key"]; title: string; steps: readonly number[] }[] = [
  { key: "write", title: "Write the application", steps: [12, 13, 14, 15] },
  { key: "own_review", title: "Our own review", steps: [16, 17, 18] },
  { key: "release", title: WRITER_WORDS.steps[19].title, steps: [19] },
];
const CLIENT: GuideStep = { key: "client", ...WRITER_WORDS.steps[20], state: "current", who: "ask_client", action: null, blockedBy: null };
// without Phase 4's guide (the customers' list, the contact's Grants card): where the application stands from the writing on, by the same titles
const LISTED: Partial<Record<Stage, Pick<GuideStep, "key" | "title" | "why">>> = {
  drafting: { key: "write", title: WRITING[0]!.title, why: "The application is being written from the approved research." },
  internal_review: { key: "own_review", title: WRITING[1]!.title, why: "The text is checked the way the funder's reviewers will read it, then an owner or admin releases it to the client." },
};
const WITH_CLIENT: GuideStep = { ...CLIENT, title: "With the client" };

/** `writer`: Phase 4's writing guide (writerGuide), read by the application and Strategy pages on the platform track until the release; without it (the
 *  customers' list, the contact's Grants card) the guide ends with Phase 3's steps before the writing, then with the writing stage in words (LISTED).
 *  `base`: the application page's address. */
export type GuideOf = { track: "platform" | "outside" | null; stage: Stage; base?: string; writer?: readonly GuideStepView[] | null };

/** Where the application page's own list sends a step that links the page itself, by the step's key (fix round 3, I1): the disclosure to its section,
 *  the rest (Withdraw, Check eligibility again) to the page's buttons. */
export const APPLICATION_ANCHORS: Readonly<Record<string, string>> = { disclosure: "#disclosure", "*": "#application-actions" };

/** A step of the application page (`base`) as another page links it (fix round 2, M-g): a section's anchor on that page, and the page itself at the
 *  place the page's own list sends it (APPLICATION_ANCHORS). */
export function fromAnotherPage<S extends { key: string; action: { label: string; href: string } | null }>(s: S, base: string): S {
  if (!s.action) return s;
  const href = s.action.href === base ? `${base}${APPLICATION_ANCHORS[s.key] ?? APPLICATION_ANCHORS["*"]}` : s.action.href.startsWith("#") ? `${base}${s.action.href}` : s.action.href;
  return { ...s, action: { ...s.action, href } };
}

export function withOpsSteps(guide: readonly GuideStep[], app: GuideOf, ops: OpsStep | null): GuideStep[] {
  // an ineligible application's guide is Phase 3's one Withdraw step (guideFor's ineligible branch): nothing of Phases 4 and 5 applies to it
  const ineligible = guide.length === 1 && guide[0]!.key === "eligibility";
  if (app.track === "outside") {
    const kept = guide.filter((s) => OUTSIDE_KEEPS.has(s.key));
    if (!ops || ineligible) return kept;
    // Decision B2-g: on the outside track only eligibility gates Phase 5's work (GR513); the profile, documents and rules steps there run beside
    // it, so they never hide the operator's next Phase 5 step.
    // shortcut: a step says only its place, not whether it is met, so the outside track waits while eligibility is the current step (an
    // ineligible decision, or no decision with every earlier step done); an outside start always has a decision (T6-a), so that covers it
    return [...kept, kept.some((s) => s.key === "eligibility" && s.state === "current") ? { ...opsView(ops), state: "upcoming" } : opsView(ops)];
  }
  if (ineligible || app.stage === "withdrawn") return [...guide];
  // released (contract C-1): everything before the client's approval is done, as Phase 4's own guide says. Phase 3's writing step goes: it stays
  // blocked after the submission (its brief is no longer in force) and on a grant that closed while the client submitted.
  if (!writesHere(app.track, app.stage)) {
    const before = [...guide.filter((s) => s.key !== "writing"), ...WRITING.map(({ key, title }) => ({ ...CLIENT, key, title }))];
    return [...before.map((s): GuideStep => ({ ...s, state: "done", action: null, blockedBy: null })),
      ...(ops ? [opsView(ops)] : app.stage === "client_review" || app.stage === "ready_to_submit" ? [WITH_CLIENT] : [])];
  }
  const gate = guide.find((s) => s.key === "writing");
  if (gate?.action) return [...guide]; // a strategy approved as Decline ends with Phase 3's Withdraw
  if (!app.writer) {
    const listed = LISTED[app.stage];
    if (!listed) return [...guide];
    const held = gate?.state === "current" && gate.title === NOT_READY_FOR_WRITING && gate.why !== PACKET_BLOCK_WORDS.test_data; // a grant that closed, say
    const steps = guide.filter((s) => s.key !== "writing" || held);
    const current = steps.every((s) => s.state === "done");
    return [...steps, { ...listed, state: current ? "current" : "upcoming", who: "you", blockedBy: null, action: current && app.base ? { label: "Open Writing", href: `${app.base}/writing` } : null }];
  }

  const writer = app.writer;
  const first = writer.find((s) => s.n === 12)!;
  const started = first.state === "done";
  const opened = started || (first.action?.href.endsWith("#start") ?? false);
  // Phase 3's "Ready for writing" goes once Phase 4 offers Start writing, its steps say the rest; a block that holds live writing (a grant that
  // closed, say) stays while it is the step to do, and test data's own block does not stop its writing
  const testData = writer.some((s) => s.n === 20 && s.state === "blocked");
  const steps = guide.filter((s) => s.key !== "writing" || !opened || (s.state === "current" && s.title === NOT_READY_FOR_WRITING && !testData));
  const [write, review, release] = WRITING.map((part) => partView(part, writer, app.base)) as [GuideStep, GuideStep, GuideStep];
  const step = ops && opsView(ops);
  const prepares = ops !== null && PREPARES.has(ops.key);
  // an empty checklist leads until the writing starts, then waits beside it: a grant that asks for no document never holds the writing steps
  const leads = prepares && !(started && ops.key === "build_checklist");
  let waiting = steps.some((s) => s.state !== "done");
  for (const s of [...(step && leads ? [step] : []), write, ...(step && prepares && !leads ? [step] : []), review, release,
    // a file uploaded by hand before the release has its own next step; the release comes first
    step && !prepares ? step : partView({ key: "client", title: CLIENT.title, steps: [20] }, writer, app.base)]) {
    const current = !waiting && s.state !== "done" && (s.key === "ops" ? leads : s.key !== "client");
    const never = s.state === "blocked" && s.key !== "ops"; // test data is never released (GR102): Phase 4 blocks it from the start
    steps.push(current || never || s.state === "done" ? s : { ...s, state: "upcoming", action: null, blockedBy: null });
    waiting ||= current;
  }
  return steps;
}

function opsView(ops: OpsStep): GuideStep {
  return {
    key: "ops", title: ops.title, why: ops.why, state: ops.blockedBy ? "blocked" : "current", who: ops.who, blockedBy: ops.blockedBy,
    action: { label: `Go to ${OPS_SECTION_WORDS[ops.href] ?? "the section"}`, href: ops.href },
  };
}

// a part of Phase 4's guide as one step: its current step's words, way and stop, under the part's own title
function partView(part: (typeof WRITING)[number], writer: readonly GuideStepView[], base: string | undefined): GuideStep {
  const mine = writer.filter((s) => part.steps.includes(s.n));
  const at = mine.find((s) => s.state === "current") ?? mine.find((s) => s.state !== "done") ?? mine[0]!;
  return {
    key: part.key, title: part.title, why: at.title === part.title ? at.why : `${at.title}. ${at.why}`, state: at.state, blockedBy: at.blockedBy,
    who: at.who === "client" ? "ask_client" : at.who,
    action: at.action && at.action.href !== base ? at.action : null, // "Open the application" leads to this page itself
  };
}
