import type { FunderEventKind, MilestoneKind } from "./contract";
import { MILESTONE_WORDS } from "./milestones";

// Grant platform Phase 5: fixed words shown on the agency operations pages.

export const SUBMISSION_LINE = "The client reviews, signs and submits. We never submit or certify for them.";
export const AWARDS_LINE = "These are the amounts recorded from funder notices. They do not predict future awards.";
// Task 4 fix round 1 (ruling T4-b): a version whose stored file cannot be read is never checked by waiting
export const FILE_NOT_CHECKED = "This file could not be checked. Upload the final file again.";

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
  onTime: "On time means submitted at or before the funder's deadline.",
  update: "Anything the funder says after the submission: received, a question, a technical rejection, a site visit.",
  closeout: "The funder's sign-off that the award is finished. Its dates start the keep periods of this application's documents.",
} as const;

// The words of a milestone kind and of a funder update kind, read on the server and in the sections alike.
export const milestoneWords = (kind: MilestoneKind) => MILESTONE_WORDS[kind].charAt(0).toUpperCase() + MILESTONE_WORDS[kind].slice(1);
export const EVENT_WORDS: Record<FunderEventKind, string> = {
  received: "Received", validated: "Validated", rejected_technical: "Rejected for a technical problem", under_review: "Under review",
  information_requested: "More information asked for", interview_or_site_visit: "Interview or site visit", other: "Other",
};
