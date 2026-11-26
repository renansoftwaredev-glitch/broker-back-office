import type { GrantStage } from "@/lib/grants/retention";
import type { OpsSnapshot, OpsStep, OpsStepKey } from "./contract";
import { milestonePlan } from "./milestones";
import { PACKAGE_UNCHECKED_WHY, SUBMISSION_LINE, USE_RELEASED, WITHDRAWN_WORDS } from "./words";

// Grant platform Phase 5 (contract C-3, spec §9, §10): what happens next on an application, and who does it. Pure. The application page
// shows it as its "What happens next" line; Phase 3's guide can append it after the strategy steps (C-4). Each step names the section of
// the application page it is done in (href, an anchor there). The steps follow the flows of spec §9: lead, dates, checklist, the final
// file, the agency's approval, the client's written approval, the submission the client makes, the funder's decision, reporting dates,
// closeout. The dates and the checklist are asked for only while the file is being prepared; from client review on, the approval and
// the submission come first. Test data takes the same steps (its rows say "Test data" where they show).

export type Stage = GrantStage;

// the stages in which the application is still being prepared (before the client reviews it)
const PREPARING = new Set<Stage>(["discovered", "eligibility_review", "client_information_needed", "strategy_in_progress", "strategy_approval", "drafting", "internal_review"]);

/** The platform track (no track yet counts as it) until Phase 4's release: the file is written, reviewed and released here (contract C-1). */
export const writesHere = (track: OpsSnapshot["prepTrack"], stage: Stage): boolean => track !== "outside" && PREPARING.has(stage);

const STEPS: Record<OpsStepKey, { title: string; why: string; section: string }> = {
  choose_lead: { title: "Choose a lead", why: "One person is responsible for this application and gets its reminders.", section: "team" },
  plan_dates: {
    title: "Plan the dates",
    why: "The dates count back from the funder's deadline: client documents 14 days before, internal review 7, client approval 4, submit by 2.",
    section: "team",
  },
  build_checklist: {
    title: "Add what the funder asks for",
    why: "List each document the funder asks for, in the funder's words, so everyone can see what is still missing.",
    section: "checklist",
  },
  register_version: {
    title: "Upload the final file",
    why: "The final application file becomes a numbered version. The client approves that exact file.",
    section: "versions",
  },
  approve_inside: {
    title: "Approve the file inside the agency",
    why: "An owner or admin checks the final file before the client is asked to approve it.",
    section: "versions",
  },
  get_client_approval: {
    title: "Get the client's written approval",
    why: "The client approves this exact version in writing: a signed form, an email saved as a PDF, or an e-signature.",
    section: "versions",
  },
  record_submission: { title: "Record the submission once the client has submitted it", why: SUBMISSION_LINE, section: "submission" },
  record_decision: {
    title: "Record the funder's decision",
    why: "Record each funder update as it arrives. When the decision comes, record it with the funder's notice attached.",
    section: "outcome",
  },
  add_reporting_dates: {
    title: "Add the reporting dates",
    why: "The award notice says when reports are due. Each date becomes a task with its reminders.",
    section: "outcome",
  },
  record_closeout: {
    title: "Record the closeout",
    why: "When the funder closes the award, record the final report and closeout dates. They start the keep periods of this application's documents.",
    section: "outcome",
  },
};

// fix wave (T11 M3): a plan whose every date is already past makes nothing, so "Plan the dates" would never clear
// Mirrors the database's grant_milestone_plan (which dates it makes): a change to one must change the other.
export function planAhead(d: NonNullable<OpsSnapshot["deadline"]>, now: Date): boolean {
  const plan = milestonePlan({ closeAt: d.at, closeDate: d.date, closeTz: d.tz, basis: d.at ? "stated" : "unknown", rolling: false, now });
  return Array.isArray(plan) && plan.length > 0;
}

export function opsNextStep(snapshot: OpsSnapshot, stage: Stage, role: "owner" | "admin" | "staff", now = new Date()): OpsStep | null {
  const step = (key: OpsStepKey, over: Partial<Pick<OpsStep, "title" | "why" | "who" | "blockedBy">> = {}): OpsStep => {
    const { title, why, section } = STEPS[key];
    return { key, title, why, who: "you", href: `#ops-${section}`, blockedBy: null, ...over };
  };
  const byAdmin = role === "staff" ? "owner_or_admin" : "you";

  if (stage === "withdrawn" || stage === "declined" || snapshot.closedOutOn !== null) return null;
  if (!snapshot.lead) return step("choose_lead");

  const version = snapshot.currentVersion;
  if (PREPARING.has(stage) || stage === "client_review") {
    // bridge B4 (B4-c): a released package that is no version yet comes first
    if (stage === "client_review" && snapshot.releasedPackage?.next) {
      return step("register_version", { title: USE_RELEASED, who: byAdmin, why: "The package released to the client becomes the next version, so the client approves exactly what was released." });
    }
    // fix round 1 (I1): only before the final file is in; after it, the file's approval is next (spec §9.6)
    const preparing = PREPARING.has(stage) && !version;
    if (preparing && snapshot.milestones.length === 0 && snapshot.deadline && planAhead(snapshot.deadline, now)) return step("plan_dates");
    if (preparing && snapshot.checklist.required === 0) return step("build_checklist");
    // Phase 4's writing steps come next: the guide shows them (an earlier release's version says nothing while the writing is changed)
    if ((!version || version.source === "platform_export") && writesHere(snapshot.prepTrack, stage)) return null;
    const rewrite = (what: string) => step("register_version", {
      title: "Change the text and release it again",
      why: `${what} Send the writing back to drafting, change it and release it again. The new package becomes the next version and needs its own approvals.`,
    });
    // fix round 1 (I3): after a release the way on is the writing; an upload by hand stays possible lower on the page (B4-f)
    if (!version) return snapshot.releasedHere ? rewrite(WITHDRAWN_WORDS[snapshot.withdrawnSource ?? "platform_export"]) : step("register_version");
    if (snapshot.approval.state === "changes_requested" && version.source === "platform_export") return rewrite("The client asked for changes.");
    if (snapshot.approval.state === "changes_requested") {
      return step("register_version", {
        title: "Upload the changed file",
        why: "The client asked for changes. The changed file becomes a new version and needs its own approvals.",
      });
    }
    // fix round 1 (I5): the released package's own words, for anyone who presses Check again
    if (version.status === "fingerprinting" && version.source === "platform_export") {
      return step("approve_inside", { title: "Check the released package again", why: PACKAGE_UNCHECKED_WHY });
    }
    if (version.status === "fingerprinting") {
      return step("approve_inside", { who: byAdmin, blockedBy: "The file is still being checked. Press Check again on the version in a minute." });
    }
    if (version.status === "registered") return step("approve_inside", { who: byAdmin });
    return step("get_client_approval", { who: "ask_client" });
  }
  if (stage === "ready_to_submit") return step("record_submission");
  if (stage === "submitted") return step("record_decision");
  if (stage === "awarded") {
    if (!snapshot.milestones.some((m) => m.kind === "report_due")) return step("add_reporting_dates");
    return step("record_closeout", { who: byAdmin });
  }
  return null;
}
