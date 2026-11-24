import type { GuideStep } from "@/lib/grants/guide/steps";
import type { OpsStep } from "./contract";
import { OPS_SECTION_WORDS } from "./words";

// Grant platform Phase 5 bridge B2 (contract C-4): Phase 3's guide with Phase 5's next step as its last step. Pure.
// B2-b: on the outside track the strategy steps do not apply (the database refuses strategy stages there, GR512), so only these stay.
const OUTSIDE_KEEPS = new Set<GuideStep["key"]>(["profile", "documents", "rules", "eligibility", "disclosure"]);

export function withOpsSteps(guide: readonly GuideStep[], track: "platform" | "outside" | null, ops: OpsStep | null, submitted = false): GuideStep[] {
  // once submitted, writing is over: Phase 3's writing step stays blocked after submission (its brief is no longer in force), and it would keep
  // Phase 5's decision and closeout steps waiting forever
  const kept = track === "outside" ? guide.filter((s) => OUTSIDE_KEEPS.has(s.key)) : guide.filter((s) => !(submitted && s.key === "writing"));
  // an ineligible application's guide is Phase 3's one Withdraw step (guideFor's ineligible branch): nothing of Phase 5 applies to it
  const ineligible = guide.length === 1 && guide[0]!.key === "eligibility";
  if (!ops || ineligible) return kept;
  // B2-c: later while an earlier step is not done. Decision B2-g: on the outside track only eligibility gates Phase 5's work (GR513); the
  // profile, documents and rules steps there run beside it, so they never hide the operator's next Phase 5 step.
  // shortcut: a step says only its place, not whether it is met, so the outside track waits while eligibility is the current step (an
  // ineligible decision, or no decision with every earlier step done); an outside start always has a decision (T6-a), so that covers it
  const waits = track === "outside" ? kept.some((s) => s.key === "eligibility" && s.state === "current") : kept.some((s) => s.state !== "done");
  const state: GuideStep["state"] = waits ? "upcoming" : ops.blockedBy ? "blocked" : "current";
  return [...kept, {
    key: "ops", title: ops.title, why: ops.why, state, who: ops.who, blockedBy: ops.blockedBy,
    action: { label: `Go to ${OPS_SECTION_WORDS[ops.href] ?? "the section"}`, href: ops.href },
  }];
}
