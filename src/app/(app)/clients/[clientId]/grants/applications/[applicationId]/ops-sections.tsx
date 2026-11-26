import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { TestDataTag } from "@/components/grants/test-data-note";
import { contactName } from "@/lib/contacts/phone";
import { CODE_MESSAGES, type Supabase } from "@/lib/actions/common";
import { getAgencyRole, getUserId, row, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime, formatMoney } from "@/lib/format";
import type { Workspace } from "@/lib/grants/data";
import { DOC_KIND_LABELS, type GrantDocKind } from "@/lib/grants/documents";
import { approvalStatement, clientFingerprint } from "@/lib/grants/ops/approval";
import type { FunderEventKind, MilestoneKind, PackageKind, VersionStatus } from "@/lib/grants/ops/contract";
import { opsNextStep, planAhead, type Stage } from "@/lib/grants/ops/next-step";
import { loadOps, type OpsData } from "@/lib/grants/ops/snapshot";
import { FunderResearchChecklistSource } from "@/lib/grants/ops/sources/checklist-source";
import { httpsUrl } from "@/lib/grants/search";
import { EVENT_WORDS, milestoneWords } from "@/lib/grants/ops/words";
import { DEADLINE_ZONES, dateWords, isDeadlineZone, zonedWords } from "@/lib/grants/time";
import { createServerSupabase } from "@/lib/supabase/server";
import { zoneWords } from "@/lib/time";
import { ChecklistSection, type ResearchView } from "./checklist-section";
import { FunderUpdates } from "./funder-updates";
import type { Option } from "./ops-form";
import { OutcomeSection } from "./outcome-section";
import { SubmissionSection } from "./submission-section";
import { type MilestoneView, TeamDates } from "./team-dates";
import { type RewriteView, VersionsSection } from "./versions-section";
import { PLATFORM_EXPORT_KIND } from "@/lib/grants/writer/kinds";

// Grant platform Phase 5 Task 11 (spec §9, §10; contract C-3): the application page's operations sections, read under the caller's row-level
// security (loadOps) and rendered in the house Section cards: "What happens next" from opsNextStep, then Team and dates, Documents checklist,
// Versions and client approval, Submission, Funder updates, Outcome and closeout. The form of the next step is the section's primary action;
// every other form starts closed. Times show in their own zones (F2); test-data rows say "Test data" (C-8), and an approval, submission or
// decision of test data starts its words with it. The page renders this in one line (merge safety: Phases 3 and 4 edit that page too).

const METHOD: Record<string, string> = { e_signature: "e-signature", signed_document: "signed form", email: "email saved as a PDF", phone: "phone call", in_person: "meeting" };
const CHANNEL: Record<string, string> = { grants_gov: "Grants.gov", funder_portal: "the funder's portal", email: "email", mail: "mail", other: "another way", portal: "the funder's portal", letter: "letter", phone: "phone", meeting: "meeting" };
const SIGNING: Record<string, string> = { sent: "not signed yet", viewed: "opened, not signed yet", signed: "signed", paper_requested: "a paper copy was asked for", expired: "expired" };
const DECISION: Record<string, string> = { awarded: "Awarded", declined: "Declined", withdrawn: "Withdrawn by the client" };
const AFTER = new Set<string>(["submitted", "awarded", "declined", "withdrawn"]);

// Bridge B1: the approved research's rules not yet on the checklist. No approved research (GR520) shows no block; test research for a live
// application (GR521) shows its words instead.
async function researchFor(supabase: Supabase, applicationId: number): Promise<{ research: ResearchView[]; note: string | null }> {
  try {
    const items = await new FunderResearchChecklistSource().items(supabase, applicationId);
    const research: ResearchView[] = items.flatMap((i) => {
      const url = httpsUrl(i.citationUrl);
      return !i.added && i.ref !== null && url && i.citationQuote ? [{ ref: i.ref, title: i.title, citationUrl: url, quote: i.citationQuote }] : [];
    });
    return { research, note: null };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "GR520") return { research: [], note: null };
    if (code === "GR521") return { research: [], note: CODE_MESSAGES.GR521! };
    throw e;
  }
}

export async function OpsSections({ clientId, agencyId, timeZone, applicationId, workspace }: {
  clientId: number; agencyId: number; timeZone: string; applicationId: number; workspace: Workspace;
}) {
  const supabase = await createServerSupabase();
  const [data, team, role, me, contacts, agency] = await Promise.all([
    loadOps(supabase, applicationId),
    getClientTeam(clientId),
    getAgencyRole(agencyId),
    getUserId(),
    supabase.from("contacts").select("id, first_name, last_name, email, phone").eq("client_id", clientId).eq("company_id", workspace.companyId).order("id").limit(200)
      .then((r) => rows(r, "load the company's contacts")),
    supabase.from("agencies").select("name").eq("id", agencyId).maybeSingle().then((r) => row(r, "load the agency")),
  ]);
  if (!data) return null;
  const { snapshot: s, app, record, current } = data;
  const [research, fromResearch] = await Promise.all([
    researchFor(supabase, app.id),
    supabase.from("grant_package_items").select("id").eq("application_id", app.id).eq("source", "funder_research").limit(500)
      .then((r) => new Set(rows(r, "load the checklist's sources").map((i) => i.id))),
  ]);
  const stage = app.stage as Stage;
  const roleKey = role === "owner" || role === "admin" ? role : "staff";
  const admin = roleKey !== "staff";
  const step = opsNextStep(s, stage, roleKey);
  // fix round 1 (M8): an ineligible application has one instruction, the guide's Withdraw; nothing here asks for an approval meanwhile (GR513)
  const ineligible = app.eligibility_decision === "ineligible" && !AFTER.has(stage);
  const primary = ineligible ? null : (step?.key ?? null);
  const now = new Date().getTime();
  const canWrite = !workspace.archived && stage !== "withdrawn";
  const test = (t: boolean) => (t ? "Test data: " : "");

  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const person = (id: string | null) => (id ? (emails.get(id) ?? "a former team member") : "the automatic check");
  const people: Option[] = data.reachable.flatMap((id) => (emails.has(id) ? [[id, emails.get(id)!] as const] : []));
  const leadOptions: Option[] = admin ? people : s.lead ? [] : people.filter(([id]) => id === me).map(([id, email]) => [id, `Me (${email})`] as const);
  const zone = s.deadline && isDeadlineZone(s.deadline.tz) ? s.deadline.tz : isDeadlineZone(timeZone) ? timeZone : "America/New_York";

  // the workspace's stored documents; a version's own file is never evidence, a receipt or a notice (ruling T7-a)
  const versionFiles = new Set(data.versions.map((v) => v.grant_document_id));
  const docName = (id: number | null) => (id === null ? null : (data.documents.get(id)?.file_name ?? "a document no longer listed"));
  // bridge B4: a client package made here becomes a version through its release, never by hand, and is never evidence, a receipt or a notice
  const stored = [...data.documents.values()].filter((d) => d.status === "stored" && d.kind !== PLATFORM_EXPORT_KIND);
  const docOption = (d: (typeof stored)[number]) => [String(d.vault_document_id), `${d.file_name} · ${DOC_KIND_LABELS[d.kind as GrantDocKind] ?? "Other"}`] as const;
  const others: Option[] = stored.filter((d) => !versionFiles.has(d.vault_document_id)).map(docOption);

  const milestone = (m: OpsData["milestones"][number]): MilestoneView => ({
    id: m.id, taskId: m.task_id, title: milestoneWords(m.kind) + (m.label ? `: ${m.label}` : ""), due: zonedWords(new Date(m.due_at), m.due_tz),
    assignee: m.assignee ? person(m.assignee) : "No one", done: m.done, overdue: !m.done && Date.parse(m.due_at) < now, testData: m.test_data,
    closedBySubmission: m.done && m.closed_by_submission_id !== null, // ruling F-1: the submission closed it, nobody ticked it
  });
  const reportDue = (k: MilestoneKind) => k === "report_due";

  // what the page says of the funder's deadline (F2), and of the 09:00 rule when its time is not stated (Task 2)
  const deadline = s.deadline ? (s.deadline.at ? zonedWords(new Date(s.deadline.at), s.deadline.tz) : `${dateWords(s.deadline.date)}, time not stated`) : null;
  const planNote = s.deadline && !s.deadline.at
    ? `The funder states no time for the deadline, so each planned date is due at 9:00 AM, ${zoneWords(s.deadline.tz)} time, on its day.`
    : null;

  // bridge B4: a released package is several files, so its approval wording names no page count
  const fromRelease = current?.source === "platform_export";
  const pages = current && !fromRelease ? (data.documents.get(current.grant_document_id)?.pages ?? null) : null;
  const fingerprint = current && clientFingerprint(current);
  const statement = current?.status === "internal_approved" && fingerprint && (fromRelease || pages) && agency
    ? approvalStatement({
        versionNo: current.version_no, funder: record.funder_name?.trim() || "the funder", grantTitle: record.title, fileName: current.file_name, pages,
        fingerprint, company: workspace.company, agencyName: agency.name,
      })
    : null;
  // bridge B4 (fix round 1, I3, I5): after a release, what sends staff back to the writing (its control on the Writing page)
  const rewrite: RewriteView | null = ineligible || !s.releasedHere || s.releasedPackage?.next ? null
    : !current ? (s.withdrawnSource === "outside_upload" ? "upload_withdrawn" : "withdrawn") : !fromRelease ? null : s.approval.state === "changes_requested" ? "changes" : current.status === "fingerprinting" ? "unchecked" : null;
  const versionNo = new Map(data.versions.map((v) => [v.id, v.version_no]));
  const signingIds = current ? data.requests.filter((r) => r.version_id === current.id).map((r) => r.signing_request_id) : [];
  const signing = signingIds.length === 0 ? [] : rows(await supabase.from("signing_requests").select("id, contact_id, status, sent_at, signed_at").eq("client_id", clientId).in("id", signingIds)
    .order("id", { ascending: false }), "load the signing requests");
  const contactNames = new Map(contacts.map((c) => [c.id, contactName(c)]));

  const outcomeIds = new Set(data.outcomes.map((o) => o.supersedes_id));
  const submissionIds = new Set(data.submissions.map((x) => x.supersedes_id));
  const closeout = data.closeout;
  // ruling D-1: a deadline day with no time counts to the end of that day, so on time or late is undecided only when there was no date at all
  const noTime = "The grant had no fixed deadline when this was recorded, so on time or late does not apply";
  const dayEnd = (x: OpsData["submissions"][number]) => x.deadline_day_end;

  return (
    <>
      <div id="ops-next" className="scroll-mt-24">
        <Section id="ops-next-step" title="What happens next">
          <p className="meta max-w-[70ch]">
            These sections run the application: who leads it, what is due, what the client still owes, the final file and its approvals, the
            submission and the funder&apos;s decision.
          </p>
          {s.testData && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <TestDataTag /> Every record below belongs to a test grant, so none of it is live.
            </p>
          )}
          {s.closedOutOn || stage === "declined" || stage === "withdrawn" ? (
            <p className="text-sm">
              {s.closedOutOn ? "Nothing is left to do: the award is closed out." : stage === "declined" ? "The funder declined this application. Save the reviewer feedback with the decision if it is not saved yet." : "This application was withdrawn."}
            </p>
          ) : (
            // bridge B2-d: the guide at the top of the page names the step to do now, so it is said once
            <p className="text-sm">
              The step to do now is in <AppLink href="#guide-heading">What to do next</AppLink>, at the top of the page.
            </p>
          )}
        </Section>
      </div>

      <div id="ops-team" className="scroll-mt-24">
        <Section id="ops-team-section" title="Team and dates">
          <TeamDates
            applicationId={app.id} primary={primary} canWrite={canWrite} lead={s.lead?.name ?? null} leadOptions={leadOptions} deadline={deadline} planNote={planNote}
            canPlan={s.deadline !== null && !AFTER.has(stage)} planAhead={s.deadline !== null && planAhead(s.deadline, new Date())} milestones={data.milestones.filter((m) => !reportDue(m.kind)).map(milestone)} people={people}
            zones={DEADLINE_ZONES} zone={zone}
          />
        </Section>
      </div>

      <div id="ops-checklist" className="scroll-mt-24">
        <Section id="ops-checklist-section" title="Documents checklist">
          <ChecklistSection
            applicationId={app.id} primary={primary} canWrite={canWrite && !AFTER.has(stage)} admin={admin} ready={s.checklist.ready} required={s.checklist.required}
            documents={others} contact={workspace.contact?.name ?? null} research={research.research} researchNote={research.note}
            items={data.items.map((i) => ({
              id: i.id, title: i.title, kind: i.kind as PackageKind, required: i.required, status: i.status, citationUrl: httpsUrl(i.citation_url), quote: i.citation_quote,
              document: docName(i.grant_document_id), waivedNote: i.waived_note, testData: i.test_data, fromResearch: fromResearch.has(i.id),
            }))}
          />
        </Section>
      </div>

      <div id="ops-versions" className="scroll-mt-24">
        <Section id="ops-versions-section" title="Versions and client approval">
          <VersionsSection
            applicationId={app.id} primary={primary} canWrite={canWrite} archived={workspace.archived} admin={admin} canWithdraw={!AFTER.has(stage)}
            outsideStart={app.prep_track === null && ["discovered", "eligibility_review", "client_information_needed"].includes(stage)}
            canRegister={["drafting", "internal_review", "client_review", "ready_to_submit"].includes(stage)}
            files={stored.filter((d) => !versionFiles.has(d.vault_document_id)).map(docOption)}
            documentsHref={`/clients/${clientId}/grants/customers/${workspace.id}/documents`}
            versions={data.versions.map((v) => ({
              id: v.id, no: v.version_no, source: v.source === PLATFORM_EXPORT_KIND ? DOC_KIND_LABELS.platform_export : "Uploaded file", file: v.file_name,
              fingerprint: clientFingerprint(v)?.slice(0, 12) ?? null, status: v.status as VersionStatus, registered: `Registered ${formatDateTime(v.created_at, timeZone)}`,
              internal: v.internal_approved_at
                ? `Approved inside the agency by ${person(v.internal_approved_by)}, ${formatDateTime(v.internal_approved_at, timeZone)}${v.internal_note ? `: ${v.internal_note}` : ""}`
                : null,
              withdrawn: v.withdrawn_note ? `Withdrawn: ${v.withdrawn_note}` : null, testData: v.test_data, current: v.id === current?.id,
            }))}
            checklistIncomplete={s.checklist.ready < s.checklist.required}
            released={ineligible ? null : s.releasedPackage} ineligible={ineligible}
            rewrite={rewrite} rewriteHref={`/clients/${clientId}/grants/applications/${app.id}/writing#send-back`} atReview={stage === "client_review"}
            packageHref={fromRelease && stage === "client_review" && !ineligible ? `/clients/${clientId}/grants/applications/${app.id}/writing/approve#files-heading` : null}
            statement={statement}
            statementNote={stage === "client_review" && current?.status === "internal_approved" && !data.inForce && !statement
              ? "The approval wording names the file's page count, which is not counted yet. Have the file read on the Documents tab before sending it for e-signature, or record the client's signed form or saved email."
              : null}
            canDecide={!ineligible && stage === "client_review" && current?.status === "internal_approved" && !data.inForce && !s.releasedPackage?.next}
            canRevoke={stage === "client_review" || stage === "ready_to_submit"}
            approvals={[...data.approvals].reverse().map((a) => ({
              id: a.id, inForce: a.id === data.inForce?.id, testData: a.test_data, note: a.note,
              words: test(a.test_data) + `Version ${versionNo.get(a.version_id) ?? "?"}: ` + (a.decision === "revoked"
                ? `Approval revoked by ${person(a.recorded_by)}, ${formatDateTime(a.recorded_at, timeZone)}`
                : `${a.decision === "approved" ? "Approved" : "Changes asked for"} by ${a.approver_name ?? "the client"}${a.approver_title ? `, ${a.approver_title}` : ""}, on ${
                    a.client_decided_at ? formatDateTime(a.client_decided_at, a.client_decided_tz ?? timeZone) : "a date not recorded"}, method ${METHOD[a.method ?? ""] ?? "not recorded"}${
                    a.evidence_document_id ? ` (file ${docName(a.evidence_document_id)})` : ""}`),
            }))}
            contacts={contacts.map((c) => [String(c.id), contactName(c)] as const)} evidence={others}
            signing={signing.map((r) => ({
              requestId: r.id, signed: r.status === "signed",
              words: `E-signature sent ${formatDateTime(r.sent_at, timeZone)} to ${contactNames.get(r.contact_id ?? 0) ?? "a contact"}: ${SIGNING[r.status] ?? r.status}${r.signed_at ? ` ${formatDateTime(r.signed_at, timeZone)}` : ""}`,
            }))}
            zones={DEADLINE_ZONES} zone={zone}
          />
        </Section>
      </div>

      <div id="ops-submission" className="scroll-mt-24">
        <Section id="ops-submission-section" title="Submission">
          <SubmissionSection
            primary={primary} canWrite={canWrite} canRecord={stage === "ready_to_submit" || stage === "submitted"} correcting={data.submission !== null}
            versionId={current?.id ?? null} supersedesId={data.submission?.id ?? null} receipts={others} zones={DEADLINE_ZONES} zone={zone}
            submissions={[...data.submissions].reverse().map((x) => ({
              id: x.id, testData: x.test_data,
              words: `${test(x.test_data)}Version ${versionNo.get(x.version_id) ?? "?"} submitted ${zonedWords(new Date(x.submitted_at), x.submitted_tz)} by ${x.submitted_by_name} through ${CHANNEL[x.channel] ?? x.channel}`,
              timing: x.on_time === true ? "On time" : x.on_time === false ? "Late" : noTime,
              details: [
                dayEnd(x) && `The funder states no time for the deadline, so it was taken as the end of its day: 11:59:59 PM, ${zoneWords(x.deadline_tz ?? "America/New_York")} time.`,
                x.confirmation_number && `Confirmation number ${x.confirmation_number}`,
                x.confirmation_document_id && `Receipt: ${docName(x.confirmation_document_id)}`,
                x.requested_cents !== null && `Asks for ${formatMoney(x.requested_cents)}`,
                x.supersedes_id && "Corrects an earlier submission",
                submissionIds.has(x.id) && "Replaced by a corrected submission",
                x.note,
              ].filter((d): d is string => typeof d === "string" && d !== ""),
            }))}
          />
        </Section>
      </div>

      <div id="ops-updates" className="scroll-mt-24">
        <Section id="ops-updates-section" title="Funder updates">
          <FunderUpdates
            canWrite={canWrite} submissionId={data.submission?.id ?? null} documents={others} zones={DEADLINE_ZONES} zone={zone}
            updates={[...data.events].reverse().map((e) => ({
              id: e.id, testData: e.test_data, summary: e.summary,
              words: `${EVENT_WORDS[e.kind as FunderEventKind] ?? "Update"}, ${zonedWords(new Date(e.occurred_at), e.occurred_tz)}, by ${CHANNEL[e.channel] ?? e.channel}${e.document_id ? ` (file ${docName(e.document_id)})` : ""}`,
              followUp: e.follow_up_due_at ? `Follow up by ${zonedWords(new Date(e.follow_up_due_at), e.occurred_tz)}` : null,
            }))}
          />
        </Section>
      </div>

      <div id="ops-outcome" className="scroll-mt-24">
        <Section id="ops-outcome-section" title="Outcome and closeout">
          <OutcomeSection
            applicationId={app.id} primary={primary} canWrite={canWrite} admin={admin} canDecide={stage === "submitted" && data.outcome === null}
            submissionId={data.submission?.id ?? null} notices={others} awarded={stage === "awarded"} people={s.closedOutOn ? [] : people} zones={DEADLINE_ZONES} zone={zone}
            reporting={data.milestones.filter((m) => reportDue(m.kind)).map(milestone)} canCloseout={admin && stage === "awarded" && !(closeout?.final_report_on && closeout.closed_out_on)}
            retentionHref={`/clients/${clientId}/grants/retention`} closeoutTestData={closeout?.test_data ?? false}
            closeout={closeout ? [
              closeout.final_report_on && `${test(closeout.test_data)}Final financial report on ${dateWords(closeout.final_report_on)}`,
              closeout.closed_out_on && `${test(closeout.test_data)}Closed out on ${dateWords(closeout.closed_out_on)}`,
              closeout.closeout_document_id && `Closeout letter: ${docName(closeout.closeout_document_id)}`,
              closeout.note,
            ].filter((d): d is string => typeof d === "string" && d !== "") : []}
            outcomes={[...data.outcomes].reverse().map((o) => ({
              id: o.id, testData: o.test_data, current: o.id === data.outcome?.id,
              words: `${test(o.test_data)}${DECISION[o.decision] ?? o.decision} on ${dateWords(o.decided_on)}${o.amount_awarded_cents ? `: ${formatMoney(o.amount_awarded_cents)}` : ""}`,
              details: [
                o.award_number && `Award number ${o.award_number}`,
                o.period_start && o.period_end && `Award period ${dateWords(o.period_start)} to ${dateWords(o.period_end)}`,
                o.match_required_cents !== null && `Matching funds required: ${formatMoney(o.match_required_cents)}`,
                o.notice_document_id && `Notice: ${docName(o.notice_document_id)}`,
                o.feedback_score_text && `Score as the funder wrote it: ${o.feedback_score_text}`,
                o.feedback_summary && `Reviewer feedback: ${o.feedback_summary}`,
                o.supersedes_id && `Corrects an earlier record${o.correction_note ? `: ${o.correction_note}` : ""}`,
                outcomeIds.has(o.id) && "Corrected by a later record",
              ].filter((d): d is string => typeof d === "string" && d !== ""),
            }))}
          />
        </Section>
      </div>
    </>
  );
}
