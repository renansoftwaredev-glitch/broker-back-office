import { dateWords, zonedWords } from "@/lib/grants/time";
import type { FunderEventKind, MilestoneKind } from "./contract";
import { MILESTONE_WORDS } from "./milestones";

// Grant platform Phase 5: fixed words shown on the agency operations pages.

export const SUBMISSION_LINE = "The client reviews, signs and submits. We never submit or certify for them.";
export const AWARDS_LINE = "These are the amounts recorded from funder notices. They do not predict future awards.";
// Task 4 fix round 1 (ruling T4-b): a version whose stored file cannot be read is never checked by waiting
export const FILE_NOT_CHECKED = "This file could not be checked. Upload the final file again.";
// Fix round 1 (I5): a released package's, which no upload replaces: it is checked again, and made again by a new release when its file is gone
export const PACKAGE_NOT_CHECKED =
  "The released package could not be read, so it is not checked yet. Press Check again on its version. If it still cannot be read, send the writing back to drafting and release it again.";
export const PACKAGE_UNCHECKED_WHY =
  "The released package is stored but is not checked yet, so it has no fingerprint. Press Check again on its version. If it still cannot be read, send the writing back to drafting and release it again.";
// Bridge B4: the release whose package could not be registered as a version (B4-c), and the two ways on after the release
export const RELEASE_PENDING = "The package was released. Open the application and press Use the released package.";
export const USE_RELEASED = "Use the released package";
/** What was withdrawn after a release, by the version's source (fix round 2, M-e): the guide's step and the Versions section say the same. */
export const WITHDRAWN_WORDS = { platform_export: "The version the release made was withdrawn.", outside_upload: "The file uploaded by hand was withdrawn." } as const;
/** What became of the released package, on the Release page (fix round 1, M6): `use` says whether the button that uses it is there now. */
export function releasedVersionWords(version: { version_no: number; status: string } | null, use: "button" | "archived" | "none"): string {
  if (!version) {
    return use === "button" ? "The package is not a version of the application yet: an owner or admin uses it on the application page."
      : use === "archived" ? "The package is not a version of the application. This grant workspace is archived, so it cannot be used now."
      : "The package did not become a version of the application.";
  }
  const is = `The package is version ${version.version_no} of the application`;
  return version.status === "internal_approved" ? `${is}, approved inside the agency. The client's written approval of it is recorded on the application page.`
    : version.status === "superseded" || version.status === "withdrawn" ? `The package was version ${version.version_no} of the application and is not the newest one now.`
    : version.status === "fingerprinting" ? `${is}. Its stored file is still to be checked on the application page.`
    : `${is}. An owner or admin approves it inside the agency on the application page.`;
}

// Task 11: the application page's operations sections. Each term they use has its tooltip (spec §10: every term gets one).
export const TERMS = {
  lead: "The one person responsible for this application. They get its reminders.",
  milestone: "A dated step before the funder's deadline. Each one is also a task in the CRM task list.",
  ready: "Ready means accepted or waived. Only required items are counted.",
  outside: "Prepared outside the platform: the final file is written elsewhere and uploaded here as a numbered version.",
  version: "A numbered copy of the final application file. Each new upload is a new version and needs its own approvals.",
  fingerprint: "A fingerprint identifies this exact stored file. Any change to the file gives a different fingerprint.",
  written: "The client's written yes to this exact version: a signed form, an email saved as a PDF, or an e-signature. A phone call or a meeting can be noted but does not count.",
  confirmation: "The tracking number that the funder's portal or receipt gives the submission.",
  onTime: "On time means submitted at or before the funder's deadline. When the funder states only a day, the deadline is the end of that day, 11:59:59 PM in the funder's time zone.",
  update: "Anything the funder says after the submission: received, a question, a technical rejection, a site visit.",
  closeout: "The funder's sign-off that the award is finished. Its dates start the keep periods of this application's documents.",
  // Task 12: the board, Deadlines and My grant work
  deadline: "The funder's deadline, in the funder's time zone. When the funder states no time, only the day is known.",
  next: "The earliest milestone of the application that is not done yet. An overdue one comes first.",
  approval: "An owner or admin approves the final file inside the agency before the client is asked to approve it.",
  column_finding: "Found and being checked against the customer's facts, or waiting for information from the client.",
  column_strategy: "The strategy for the application is being written or approved.",
  column_writing: "The application is being drafted or reviewed inside the agency.",
  column_client_review: "The client reviews the final file and approves it in writing.",
  column_ready: "The client approved the final file. The client submits it in the funder's portal.",
  column_submitted: "The client submitted it. The funder has not decided yet.",
  column_decided: "The funder awarded or declined it.",
  column_withdrawn: "Withdrawn before the funder decided. Shown only when you ask for it.",
  // Task 13: Grant analytics (spec §7)
  workload: "Counted now, whatever the period: the applications each person leads that are not awarded, declined or withdrawn, and their milestone tasks.",
  overdue: "A milestone task past its due time and not done yet.",
  entered: "From each application's stage history, on the day each move was recorded here. An application counts once in each stage it entered that month, also when a later correction moved it on.",
  between: "Calendar days from the day an application first entered the first stage to the day it first entered the second, as recorded here. A decision counts only where it stands: a corrected one counts under the corrected decision. With fewer than 3 applications, each value is shown instead of a median.",
  reviewRounds: "The rounds of our own review that were finished before an application was first released to the client, one number per application first released in the period. Applications prepared outside the platform have none.",
  deadlineUnknown: "The grant had no deadline date when the submission was recorded, so whether it was in time cannot be told.",
  unticked: "Planned steps before submission that no one ticked: the submission closed them, or they were still open when the application was decided or withdrawn. They count neither as on time nor as late.",
  requested: "The amount each application asks for, from its newest submission. A corrected resubmission replaces the one before it, so each application counts once.",
  decisions: "From the funder's notices, and the client's withdrawals after submitting: the newest of each application, so a corrected one counts once, under its corrected decision and amount.",
  testData: "Applications on test grants (recorded test files or a test server), with everything recorded on them. No figure on this page counts them. This count covers all dates; with a lead chosen, only the applications that person leads.",
  // Task 13 fix round 1 (review M5): the remaining terms of the analytics page
  openApplications: "Applications not awarded, declined or withdrawn yet.",
  deadlinesSoon: "Funder deadlines from today to 14 days out, each in the funder's zone, of the applications this person leads that are not submitted yet.",
  late: "Submitted after the funder's deadline.",
  withdrawnAfter: "The client withdrew the application after submitting it: the client's choice, not a decision of the funder.",
} as const;

// The application page's operations sections by anchor, as opsNextStep's href names them (bridge B2: the guide's ops step says "Go to <name>")
export const OPS_SECTION_WORDS: Readonly<Record<string, string>> = {
  "#ops-team": "Team and dates", "#ops-checklist": "Documents checklist", "#ops-versions": "Versions and client approval",
  "#ops-submission": "Submission", "#ops-outcome": "Outcome and closeout",
};

// Task 12 (spec §10): the board's columns in order; each title's tooltip is TERMS[`column_${key}`]. The database gives each card its key
// (public.grant_ops_board).
export const BOARD_COLUMNS = [
  ["finding", "Finding and checking"], ["strategy", "Strategy"], ["writing", "Writing"], ["client_review", "Client review"],
  ["ready", "Ready to submit"], ["submitted", "Submitted"], ["decided", "Decided"], ["withdrawn", "Withdrawn"],
] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number][0];

// The words of a milestone kind and of a funder update kind, read on the server and in the sections alike.
export const milestoneWords = (kind: MilestoneKind) => MILESTONE_WORDS[kind].charAt(0).toUpperCase() + MILESTONE_WORDS[kind].slice(1);
export const EVENT_WORDS: Record<FunderEventKind, string> = {
  received: "Received", validated: "Validated", rejected_technical: "Rejected for a technical problem", under_review: "Under review",
  information_requested: "More information asked for", interview_or_site_visit: "Interview or site visit", other: "Other",
};

// Task 12: the funder's deadline as private.grant_ops_deadline gives it (ruling T2-b), in words with its zone (F2): the instant when its time
// is known, else its day, said to have no stated time; none when the grant states no date.
export const funderDeadlineWords = (at: string | null, tz: string | null, date: string | null): string =>
  at ? zonedWords(new Date(at), tz ?? "America/New_York") : date ? `${dateWords(date)}, time not stated` : "No fixed deadline";
