import "server-only";
import type { Supabase } from "@/lib/actions/common";
import { one, row, rows } from "@/lib/data/load";
import { effectiveDeadline } from "@/lib/grants/status";
import { getClientTeam } from "@/lib/data/team";
import { localDate } from "@/lib/time";
import { checklistCounts, checklistStatus, type PackageItemRow } from "./checklist";
import type { MilestoneKind, OpsSnapshot, VersionStatus } from "./contract";

// Grant platform Phase 5 (contract C-3, spec §10): an application's operations as its page and other phases read them, under the caller's
// row-level security (an application the caller does not reach is null). loadOps reads the rows once for the application page's sections;
// getOpsSnapshot is its C-3 shape. The funder's deadline is read as private.grant_ops_deadline gives it (ruling T2-b, effectiveDeadline):
// the agency's approved review of the record's current version first, then close_at, then the close date; the checklist counts on its day,
// with today in its zone (ruling T3-b). Ruling T1-a: a lead who no longer reaches the workspace (an owner or admin of the agency, or staff
// assigned to the workspace) is no lead. The lead's name is their email, from the client's team list (getClientTeam).
// shortcut: each list reads at most 500 rows of one application, far above a real application's; page them if one ever comes near.
const MAX = 500;

const APP = "id, client_id, workspace_id, opportunity_id, stage, lead_user_id, prep_track, eligibility_decision";
const RECORD = "id, title, funder_name, data_origin, close_date, close_at, close_tz, close_time_basis, rolling, content_hash";

/** Bridge B4: the newest client package released to the client of an application (the query; null when none was). */
export const newestRelease = (db: Supabase, app: { id: number; workspace_id: number }) => db.from("grant_exports")
  .select("id, consumed_at, grant_proposals!inner(application_id)").eq("workspace_id", app.workspace_id).eq("grant_proposals.application_id", app.id)
  .eq("purpose", "client_package").not("consumed_at", "is", null).order("consumed_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();

export async function loadOps(db: Supabase, applicationId: number, now = new Date()) {
  const app = row(await db.from("grant_applications").select(APP).eq("id", applicationId).maybeSingle(), "load the grant application");
  if (!app) return null;
  const [record, client, staff, milestones, items, versions, approvals, requests, submissions, events, outcomes, closeout, documents] = await Promise.all([
    db.from("grant_opportunities").select(RECORD).eq("id", app.opportunity_id).maybeSingle().then((r) => row(r, "load the grant")),
    db.from("clients").select("agency_id").eq("id", app.client_id).maybeSingle().then((r) => row(r, "load the client")),
    db.from("grant_workspace_staff").select("user_id").eq("workspace_id", app.workspace_id).limit(MAX).then((r) => rows(r, "load the workspace's staff")),
    db.from("grant_milestones").select("id, kind, task_id, due_tz, label, test_data, closed_by_submission_id").eq("workspace_id", app.workspace_id).eq("application_id", app.id).order("id").limit(MAX).then((r) => rows(r, "load the milestones")),
    db.from("grant_package_items").select("id, title, kind, required, citation_url, citation_quote, grant_document_id, accepted_at, waived_note, request_link_id, test_data").eq("workspace_id", app.workspace_id).eq("application_id", app.id)
      .order("id").limit(MAX).then((r) => rows(r, "load the checklist")),
    db.from("grant_application_versions").select("id, version_no, source, export_ref, grant_document_id, file_name, fingerprint, status, internal_approved_by, internal_approved_at, internal_note, withdrawn_note, test_data, created_by, created_at, grant_exports(content_hash)").eq("workspace_id", app.workspace_id).eq("application_id", app.id)
      .order("version_no", { ascending: false }).limit(MAX).then((r) => rows(r, "load the versions")),
    db.from("grant_client_approvals").select("id, version_id, decision, revokes_id, approver_name, approver_title, method, evidence_document_id, client_decided_at, client_decided_tz, note, test_data, recorded_by, recorded_at").eq("workspace_id", app.workspace_id).eq("application_id", app.id)
      .order("id").limit(MAX).then((r) => rows(r, "load the client approvals")),
    db.from("grant_approval_requests").select("version_id, signing_request_id").eq("workspace_id", app.workspace_id).eq("application_id", app.id).order("id").limit(MAX).then((r) => rows(r, "load the signing requests")),
    db.from("grant_submissions").select("id, version_id, submitted_at, submitted_tz, submitted_by_name, channel, confirmation_number, confirmation_document_id, requested_cents, on_time, deadline_at, deadline_tz, deadline_day_end, supersedes_id, note, test_data").eq("workspace_id", app.workspace_id).eq("application_id", app.id)
      .order("id").limit(MAX).then((r) => rows(r, "load the submissions")),
    db.from("grant_funder_events").select("id, submission_id, kind, occurred_at, occurred_tz, channel, summary, document_id, follow_up_due_at, test_data").eq("workspace_id", app.workspace_id).eq("application_id", app.id)
      .order("id").limit(MAX).then((r) => rows(r, "load the funder updates")),
    db.from("grant_outcomes").select("id, decision, decided_on, notice_document_id, amount_awarded_cents, award_number, period_start, period_end, match_required_cents, feedback_summary, feedback_score_text, supersedes_id, correction_note, test_data").eq("workspace_id", app.workspace_id).eq("application_id", app.id)
      .order("id").limit(MAX).then((r) => rows(r, "load the decisions")),
    db.from("grant_closeouts").select("final_report_on, closed_out_on, closeout_document_id, note, test_data").eq("workspace_id", app.workspace_id).eq("application_id", app.id).maybeSingle().then((r) => row(r, "load the closeout")),
    db.from("grant_documents").select("vault_document_id, kind, pages, valid_until, vault_documents(file_name, status)").eq("workspace_id", app.workspace_id)
      .order("id").limit(MAX).then((r) => rows(r, "load the workspace's documents")),
  ]);
  if (!record || !client) return null;

  // bridge B4 (B4-c): the newest released client package, while the application is at client review on the platform track
  const released = app.stage !== "client_review" || app.prep_track === "outside" ? null : row(await newestRelease(db, app), "load the released package");

  const linkIds = items.flatMap((i) => (i.request_link_id === null ? [] : [i.request_link_id]));
  const [review, team, tasks, links] = await Promise.all([
    db.from("grant_requirement_reviews").select("deadline_at, deadline_tz").eq("opportunity_id", record.id).eq("owner_agency_id", client.agency_id)
      .eq("content_hash", record.content_hash).not("approved_at", "is", null).not("deadline_at", "is", null).maybeSingle().then((r) => row(r, "load the grant's review")),
    getClientTeam(app.client_id),
    milestones.length === 0 ? [] : db.from("tasks").select("id, title, due_at, done_at, assignee_user_id").eq("client_id", app.client_id)
      .in("id", milestones.map((m) => m.task_id)).then((r) => rows(r, "load the milestone tasks")),
    linkIds.length === 0 ? [] : db.from("document_links").select("id, revoked_at, expires_at").eq("client_id", app.client_id).in("id", linkIds)
      .then((r) => rows(r, "load the document links")),
  ]);

  const e = effectiveDeadline({ ...record, close_time_basis: record.close_time_basis as "stated", reviewed_deadline: review?.deadline_at && review.deadline_tz ? { at: review.deadline_at, tz: review.deadline_tz } : null });
  const tz = e?.tz ?? record.close_tz ?? "America/New_York";
  const deadline = e ? { at: e.at.toISOString(), date: localDate(e.at, tz), tz } : record.close_date ? { at: null, date: record.close_date, tz } : null;
  const today = localDate(now, tz);

  const docs = new Map(documents.map((d) => [d.vault_document_id, { ...d, file_name: one(d.vault_documents)?.file_name ?? "", status: one(d.vault_documents)?.status ?? "disposed" }]));
  const open = new Set(links.filter((l) => l.revoked_at === null && Date.parse(l.expires_at) > now.getTime()).map((l) => l.id));
  const itemRows = items.map((i) => {
    const r: PackageItemRow = { ...i, valid_until: i.grant_document_id === null ? null : (docs.get(i.grant_document_id)?.valid_until ?? null), request_open: i.request_link_id !== null && open.has(i.request_link_id) };
    return { ...i, row: r, status: checklistStatus(r, deadline?.date ?? null, today) };
  });

  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const milestoneRows = milestones.flatMap((m) => {
    const t = taskById.get(m.task_id);
    return t?.due_at ? [{ ...m, kind: m.kind as MilestoneKind, due_at: t.due_at, done: t.done_at !== null, assignee: t.assignee_user_id }] : [];
  });

  const { reachable, lead, current, inForce, approval, submission, outcome } = shapeOps({
    leadUserId: app.lead_user_id, team, staff, versions, approvals, submissions, outcomes,
  });

  const snapshot: OpsSnapshot = {
    applicationId: app.id,
    lead,
    prepTrack: app.prep_track as OpsSnapshot["prepTrack"],
    milestones: milestoneRows.map((m) => ({ id: m.id, kind: m.kind, dueAt: m.due_at, dueTz: m.due_tz, done: m.done, assigneeId: m.assignee })),
    checklist: checklistCounts(itemRows.map((i) => i.row), deadline?.date ?? null, today),
    currentVersion: current && { id: current.id, versionNo: current.version_no, status: current.status as VersionStatus, fingerprint: current.fingerprint,
      source: current.source as "outside_upload" },
    approval,
    submission: submission && { id: submission.id, submittedAt: submission.submitted_at, onTime: submission.on_time },
    outcome: outcome && { decision: outcome.decision as "awarded", decidedOn: outcome.decided_on, amountAwardedCents: outcome.amount_awarded_cents },
    closedOutOn: closeout?.closed_out_on ?? null,
    testData: record.data_origin !== "live",
    deadline,
    releasedPackage: releasedPackageOf(released, versions, current),
    releasedHere: released !== null,
    withdrawnSource: withdrawnSourceOf(versions, current),
  };
  return {
    snapshot, app, record, deadline, reachable: [...reachable], items: itemRows, milestones: milestoneRows, tasks: taskById, versions, current, approvals,
    inForce, requests, submissions, submission, events, outcomes, outcome, closeout, documents: docs,
  };
}

// Bridge B4 (B4-c), pure: the newest released package while no version holds it (a withdrawn one counts: it was used), when it comes before the version
// the application has; none once a version was registered at or after the release (fix round 2, M-f: as private.grant_release_export and
// private.grant_package_waiting read it).
export function releasedPackageOf(released: { id: number; consumed_at: string | null } | null, versions: readonly { export_ref: number | null }[],
  current: { created_at: string } | null): OpsSnapshot["releasedPackage"] {
  if (!released?.consumed_at || versions.some((v) => v.export_ref === released.id)) return null;
  return current === null || Date.parse(current.created_at) < Date.parse(released.consumed_at) ? { exportId: released.id, next: true } : null;
}

/** Fix round 2 (M-e), pure: what was withdrawn, the newest withdrawn version's source (`versions` newest first), while no version is current. */
export const withdrawnSourceOf = (versions: readonly { status: string; source: string }[], current: unknown): OpsSnapshot["withdrawnSource"] =>
  current ? null : ((versions.find((v) => v.status === "withdrawn")?.source ?? null) as OpsSnapshot["withdrawnSource"]);

/** Why the released package is changed in the writing and released again: the client asked for changes, its version was withdrawn (or, M-e, the file
 *  uploaded by hand after it), or its stored file is not checked. */
export type RewriteView = "changes" | "withdrawn" | "upload_withdrawn" | "unchecked";
/** Bridge B4 (fix round 1, I3, I5), pure: after a release, what sends staff back to the writing (its control on the Writing page); none for an ineligible
 *  application, before a release, while the release comes next, or for a version in force that is not the release's. */
export function rewriteOf(s: OpsSnapshot, ineligible: boolean, current: { source: string; status: string } | null): RewriteView | null {
  if (ineligible || !s.releasedHere || s.releasedPackage?.next) return null;
  if (!current) return s.withdrawnSource === "outside_upload" ? "upload_withdrawn" : "withdrawn";
  if (current.source !== "platform_export") return null;
  return s.approval.state === "changes_requested" ? "changes" : current.status === "fingerprinting" ? "unchecked" : null;
}

/** The Release page's "Use the released package" (fix round 1, M6): the button while it is there; none off client review, on the outside track, for an
 *  ineligible application or once no release comes next (fix round 2, M-f: a version registered at or after it, releasedPackageOf); archived in an
 *  archived workspace. `versions` newest first. */
export function releaseUse(a: { stage: string; outside: boolean; ineligible: boolean; archived: boolean }, released: { id: number; consumed_at: string | null } | null,
  versions: readonly { export_ref: number | null; status: string; created_at: string }[]): "button" | "archived" | "none" {
  const usable = released !== null && releasedPackageOf(released, versions, versions.find((v) => v.status !== "superseded" && v.status !== "withdrawn") ?? null) !== null;
  return a.stage !== "client_review" || a.outside || a.ineligible || !usable ? "none" : a.archived ? "archived" : "button";
}

type Superseding = { id: number; supersedes_id: number | null };

// The pure part of loadOps (review T11 M6, unit-tested): who the lead is (ruling T1-a: the reachable set is the agency's owners and admins
// plus the workspace's staff, as private.grant_ops_reachable_users), the current version, the client's decision in force on it, and the
// newest submission and decision (the one nothing supersedes: every later one names the one it replaces).
export function shapeOps<
  V extends { id: number; status: string },
  A extends { id: number; version_id: number; decision: string; revokes_id: number | null },
  S extends Superseding,
  O extends Superseding,
>(p: {
  leadUserId: string | null;
  team: { userId: string; role: string; email: string }[];
  staff: { user_id: string }[];
  versions: V[]; // newest first
  approvals: A[]; // oldest first
  submissions: S[]; // oldest first
  outcomes: O[]; // oldest first
}) {
  const reachable = new Set([...p.team.filter((m) => m.role !== "staff").map((m) => m.userId), ...p.staff.map((s) => s.user_id)]);
  const leadId = p.leadUserId && reachable.has(p.leadUserId) ? p.leadUserId : null; // T1-a
  const lead = leadId ? { userId: leadId, name: p.team.find((m) => m.userId === leadId)?.email || "A team member" } : null;

  const current = p.versions.find((v) => v.status !== "superseded" && v.status !== "withdrawn") ?? null;
  const revoked = new Set(p.approvals.flatMap((a) => (a.decision === "revoked" && a.revokes_id !== null ? [a.revokes_id] : [])));
  const decisions = current ? p.approvals.filter((a) => a.version_id === current.id && a.decision !== "revoked" && !revoked.has(a.id)) : [];
  const inForce = decisions.find((a) => a.decision === "approved") ?? null;
  const latest = decisions.at(-1) ?? null;
  const approval: OpsSnapshot["approval"] = inForce
    ? { state: "approved", approvalId: inForce.id }
    : latest?.decision === "changes_requested"
      ? { state: "changes_requested", approvalId: latest.id }
      : { state: current?.status === "internal_approved" ? "waiting" : "none", approvalId: null };
  const newest = <T extends Superseding>(list: T[]) => {
    const replaced = new Set(list.map((x) => x.supersedes_id));
    return list.filter((x) => !replaced.has(x.id)).at(-1) ?? null;
  };
  return { reachable, lead, current, inForce, approval, submission: newest(p.submissions), outcome: newest(p.outcomes) };
}

export type OpsData = NonNullable<Awaited<ReturnType<typeof loadOps>>>;

// Contract C-3: the application's operations under the caller's row-level security; null when the caller does not reach it. The team (for
// the lead) is read through getClientTeam, from the request's own session and not from `db`, so this needs a request context (review T11 M5).
export async function getOpsSnapshot(db: Supabase, applicationId: number): Promise<OpsSnapshot | null> {
  return (await loadOps(db, applicationId))?.snapshot ?? null;
}
