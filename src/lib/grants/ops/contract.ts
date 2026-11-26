// Grant platform Phase 5: the read model other phases use (contract C-3, v1.4) and the closed lists of spec §5.2 to §5.7. Adding a field
// is a minor change; removing or renaming one is a major one.

export const OPS_CONTRACT_VERSION = "1.4"; // 1.1 (Task 11): OpsSnapshot.deadline added; 1.2 (bridge B4): releasedPackage and currentVersion.source added; 1.3: releasedHere added; 1.4: withdrawnSource added

export type MilestoneKind = "internal" | "client_documents" | "client_approval" | "submit_by" | "follow_up" | "report_due";
export type PackageKind = "attachment" | "form" | "letter" | "registration" | "budget" | "narrative" | "other";
export type VersionStatus = "fingerprinting" | "registered" | "internal_approved" | "superseded" | "withdrawn";
export type ApprovalDecision = "approved" | "changes_requested" | "revoked";
export type ApprovalMethod = "e_signature" | "signed_document" | "email" | "phone" | "in_person";
export type SubmissionChannel = "grants_gov" | "funder_portal" | "email" | "mail" | "other";
export type FunderEventKind =
  | "received"
  | "validated"
  | "rejected_technical"
  | "under_review"
  | "information_requested"
  | "interview_or_site_visit"
  | "other";
export type OutcomeDecision = "awarded" | "declined" | "withdrawn";

export type OpsSnapshot = {
  applicationId: number;
  lead: { userId: string; name: string } | null;
  prepTrack: "platform" | "outside" | null;
  milestones: { id: number; kind: MilestoneKind; dueAt: string; dueTz: string; done: boolean; assigneeId: string | null }[];
  checklist: { required: number; ready: number; missing: number; expiring: number };
  currentVersion: { id: number; versionNo: number; status: VersionStatus; fingerprint: string | null; source: "outside_upload" | "platform_export" } | null;
  approval: { state: "none" | "waiting" | "approved" | "changes_requested"; approvalId: number | null };
  submission: { id: number; submittedAt: string; onTime: boolean | null } | null;
  outcome: { decision: OutcomeDecision; decidedOn: string; amountAwardedCents: number | null } | null;
  closedOutOn: string | null;
  testData: boolean;
  // the funder's deadline as private.grant_ops_deadline gives it (ruling T2-b): the instant when its time is known, its day (YYYY-MM-DD) in
  // its zone, the zone (America/New_York when the record names none); null when the grant states no date (rolling or none)
  deadline: { at: string | null; date: string; tz: string } | null;
  // bridge B4 (B4-c): at client review on the platform track, the newest released client package while no version holds it and none was registered after
  // it (fix round 2, M-f: a file uploaded by hand since is the client's file, and grant_release_export refuses the package); next: true (it comes before
  // the version the application has: none, or one registered before this release)
  releasedPackage: { exportId: number; next: boolean } | null;
  // 1.3: at client review on the platform track after a release, whether or not its package is a version: the text can be changed and released again
  releasedHere: boolean;
  // 1.4: with no current version, the source of the newest one, which was withdrawn; null while a version is current or none was made
  withdrawnSource: "outside_upload" | "platform_export" | null;
};

export type OpsStepKey =
  | "choose_lead"
  | "plan_dates"
  | "build_checklist"
  | "register_version"
  | "approve_inside"
  | "get_client_approval"
  | "record_submission"
  | "record_decision"
  | "add_reporting_dates"
  | "record_closeout";

export type OpsStep = {
  key: OpsStepKey;
  title: string; // plain words
  why: string;
  who: "you" | "ask_client" | "owner_or_admin";
  href: string;
  blockedBy: string | null;
};
