import { notFound } from "next/navigation";
import { cache } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { AiLimitNotice, aiLimitWords, reserveCents } from "@/components/grants/ai-limit-notice";
import { RuleChip } from "@/components/grants/ai-rule-panel";
import { AssessmentsRow } from "@/components/grants/assessments-row";
import { BriefApproveForm, type Recommendation } from "@/components/grants/brief-approve-form";
import { BriefSections } from "@/components/grants/brief-sections";
import { GuideSteps, NOT_REVIEWED } from "@/components/grants/guide-steps";
import { ResearchStart } from "@/components/grants/research-start";
import { SignoffForm } from "@/components/grants/signoff-form";
import { RequestBrief, StartStrategy, SubmitBrief } from "@/components/grants/strategy-actions";
import { Termed } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { JOB_OFF_WORDS } from "@/lib/ai/activity-words";
import { canManageBilling, getAgencyRole, getClient, getMemberRoles, parseId, row } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, humanize } from "@/lib/format";
import { getWorkspace, loadAssessment, loadGuideSnapshot, loadStrategyPage, professionalOf } from "@/lib/grants/data";
import { beingWritten, guideFor } from "@/lib/grants/guide/steps";
import { changedAfterRelease, clientQuestions, noteStage, TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { applicationGuide } from "@/lib/grants/ops/application-guide";
import { fromAnotherPage } from "@/lib/grants/ops/guide";
import { loadResearchProgress } from "@/lib/grants/progress";
import { RULE_WORDS, SCOPE_WORDS, scopeOf } from "@/lib/grants/research/ai-rule";
import { plainText, sourceName } from "@/lib/grants/search";
import { ENDED_STAGES } from "@/lib/grants/status";
import { acceptedSinceBuilt, forClient, strategyState } from "@/lib/grants/strategy-state";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

const getStrategy = cache(async (clientId: number, applicationId: number) => loadStrategyPage(await createServerSupabase(), clientId, applicationId));

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/applications/[applicationId]/strategy">) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const page = client.pack_key === "funding" ? await getStrategy(client.id, parseId(applicationId)) : null;
  return { title: page ? `Strategy: ${plainText(page.record.title)}` : "Strategy" };
}

// Fixed words (spec §10.3, §13.3, §16.2; global constraints)
const SUBMISSION = "The client reviews, signs and submits. We never submit or certify for them.";
const ENDED = new Set<string>(ENDED_STAGES);
const AFTER_RELEASE = new Set<string>(["client_review", "ready_to_submit"]);
// the guide's steps this page does; while the application is written, any other comes before the brief (bridge B6, fix round 1, I2)
const HERE = new Set<string>(["brief", "ask_client", "professional", "decide"]);
const reasonWords = (reason: string) => reason.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase());
const FAILED: Readonly<Record<string, string>> = {
  inputs_changed: "The brief could not be built: its facts or research changed while it was being built. Build it again.",
  save_refused: "The brief could not be built: a statement did not fit its sources. Build it again.",
  job_failed: "The brief could not be built. Build it again.",
  // FR-5 (merge review M-1): AI, or its Grants job, off for the client: who can turn it back on
  ai_off: `The brief could not be built. ${CODE_MESSAGES.AI001}`,
  ai_job_off: `The brief could not be built. ${JOB_OFF_WORDS.AI_JOB_OFF_GRANTS}`,
};

// Fix round 1 (task-37-review.md I-4; spec §15.1): before a grant has any research, the most its first research may cost, for owners and
// admins, as Research this funder reads it (loadResearchProgress), in whole cents; null when it cannot be worked out.
async function startReserve(clientId: number, opportunityId: number): Promise<number | null> {
  const grant = row(await (await createServerSupabase()).from("grant_opportunities").select("id, owner_agency_id, official_url, additional_info_url, attachments")
    .eq("id", opportunityId).maybeSingle(), "load the grant");
  if (!grant) return null;
  const { reserveMicrocents } = await loadResearchProgress(clientId, grant, { complete: false, figure: true, analysed: false });
  return reserveMicrocents === null ? null : reserveCents(reserveMicrocents);
}

// The Strategy page of one application (spec §10, §13, §15.3, §16.1; Task 37): what to do next, the three assessments, the strategy brief's
// twelve sections with their labels and sources, the client's confirmations and the professional review, and the decision. One primary
// action per state (strategyState): Start strategy research, Build the strategy brief, Submit for approval, Approve (owners and admins), or,
// after Investigate further, Build the brief again (fix round 1, T37-c). Phase 5 bridge B6: while the application is being written a stale brief is
// built, submitted and approved again here without moving the stage, after what the guide puts first (eligibility, a check that runs, a closed grant), said
// in its words; from client review on only a note says what changed. The guide is the application page's own list (fix round 1, M2). Task 42c (carries T37-m6-a, T37-m6-b): in strategy work with no
// research ready (none started, or a version stuck building), Research this funder, as the Funder research page offers it. A stale brief
// keeps its words and loses its standing: it says why, and cannot be approved. Test data says so (F4). Funding clients only (404 otherwise),
// the locked page without the grant desk; an application the caller does not reach is the house 404.
export default async function StrategyPage({ params }: PageProps<"/clients/[clientId]/grants/applications/[applicationId]/strategy">) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const page = await getStrategy(client.id, parseId(applicationId));
  if (!page) notFound();
  const workspace = await getWorkspace(page.app.workspace_id);
  if (!workspace) notFound();
  const supabase = await createServerSupabase();
  const [snapshot, assessment, team, agencyRole] = await Promise.all([
    loadGuideSnapshot(supabase, client.id, page.app.id), loadAssessment(supabase, page.app), getClientTeam(client.id), getAgencyRole(client.agency_id),
  ]);
  const role = agencyRole === "owner" || agencyRole === "admin" ? agencyRole : "staff";
  const who = (id: string | null) => team.find((m) => m.userId === id)?.email || "a former team member";
  const day = (iso: string) => dayIn(iso, client.timezone);
  const { app, record: r, brief, pending, claims, signoffs } = page;
  const base = `/clients/${client.id}/grants`;
  const appHref = `${base}/applications/${app.id}`;
  const here = `${appHref}/strategy`;
  const withdraw = `${appHref}#application-actions`;

  // the state: its one primary action, the approval choices and what is still open (strategyState, pure and tested); a missing item is open by
  // the snapshot's one definition (openGapIds, ruling T37-b), the same the guide counts
  const outside = app.prep_track === "outside";
  const writing = beingWritten({ stage: app.stage, outside }); // bridge B6: written on the platform, where the brief is approved again in place
  const released = noteStage(snapshot); // B6-d: nothing is reopened, a note only
  const ineligibleAfter = snapshot.decision === "ineligible" && !writing;
  // fix round 1 (I1, I2): what the guide puts before the brief while it is written, said here in its own words
  const guideNow = writing && !snapshot.testData ? (guideFor(snapshot).find((s) => s.state === "current") ?? null) : null;
  const held = guideNow !== null && !HERE.has(guideNow.key) ? guideNow : null;
  // the application page's own list, its steps linked from here where they are done there (fix round 2, M-g: the same as the status line)
  const steps = (await applicationGuide(supabase, client, snapshot, appHref)).map((s) => fromAnotherPage(s, appHref));
  const ended = ENDED.has(app.stage) ? `This application has ended: ${humanize(app.stage)}.` : null;
  const building = pending?.status === "building";
  const failed = pending?.status === "failed" ? pending : null;
  const status = brief?.status ?? null;
  const points = snapshot.professionalPoints;
  const professional = professionalOf(signoffs, points.map((p) => p.key));
  const latest = (step: string) => signoffs.find((s) => s.step_key === step && s.kind === "client_confirmed") ?? null;
  // Gate 3C I-1: the client's missing items only; the agency's own work stays in the brief with its fix link
  const gaps = claims.filter((c) => c.claimType === "missing_evidence" && !c.removed && forClient(c));
  const openGaps = new Set(snapshot.openGapIds);
  const confirmedSteps = new Set(signoffs.filter((s) => s.kind === "client_confirmed").map((s) => s.step_key));
  const state = strategyState({
    stage: app.stage, decision: snapshot.decision, outside, held: held !== null, ended: ended !== null, archived: workspace.archived, closed: snapshot.closed, profileState: snapshot.profileState, admin,
    brief: brief && {
      status: brief.status, recommendation: brief.recommendation as Recommendation | null, cap: brief.recommendation_cap as Recommendation | null, testData: brief.test_data,
      professionalReview: brief.professional_review, submitted: brief.submitted_at !== null,
    },
    pending: pending ? (pending.status as "building" | "failed") : null,
    gaps: gaps.map((c) => ({ id: c.id, text: c.text })), openGapIds: snapshot.openGapIds,
    confirmed: confirmedSteps, points: points.map((p) => p.key), professional,
  });
  const { open, primary, waived, openItems } = state;
  // Task 42c (carries T37-m6-a, T37-m6-b): the start moved the application but no research is ready (its read failed, or a version is stuck
  // building): the research is started from here as from the Funder research page; a second start is safe (its jobs are deduplicated)
  const recover = open && primary === null && app.stage === "strategy_in_progress" && !snapshot.closed
    && (snapshot.profileState === "none" || snapshot.profileState === "building");
  const reserve = ((primary === "start" && !state.researched) || recover) && role !== "staff" ? await startReserve(client.id, r.id) : null;
  const questions = clientQuestions(snapshot.missingFactKeys, claims.filter((c) => !c.removed && (c.claimType !== "missing_evidence" || forClient(c))),
    { openGapIds: openGaps, objectivesConfirmed: confirmedSteps.has("objectives"), budgetConfirmed: confirmedSteps.has("budget") });
  // FR-3 (L48): spec §4.7 does not stale a brief when the client accepts a missing item, so the brief keeps its words and says so under its recommendation
  const accepted = brief && status !== "stale" ? acceptedSinceBuilt(gaps.map((c) => ({ id: c.id, text: c.text })), confirmedSteps) : null;
  const signable = open && (status === "ready" || status === "approved");
  const rule = page.aiRule;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: appHref, label: plainText(r.title) || "Application" }}
        title="Strategy"
        intro="Puts the funder's rules next to the customer's verified facts, so you can decide whether this application is worth the work."
        meta={[workspace.company, plainText(r.funder_name), `Stage: ${humanize(app.stage)}`].filter(Boolean).join(" · ")}
        actions={
          primary === "start" ? <StartStrategy applicationId={app.id} role={role} researched={state.researched} reserveCents={reserve} primary />
            : primary === "build" || primary === "rebuild" ? <RequestBrief applicationId={app.id} role={role} again={primary === "rebuild" || writing} primary />
            : primary === "submit" && brief ? <SubmitBrief briefId={brief.id} />
            : recover ? <ResearchStart clientId={client.id} opportunityId={r.id} role={role} reserveCents={reserve} />
            : undefined
        }
      />
      <TestDataNote dataOrigin={r.data_origin} source={sourceName(r.source_key)} />

      <GuideSteps steps={steps} here={here} anchors={{ ask_client: "#signoffs", professional: "#signoffs", "*": "#brief-status" }} primary={false}
        openEvidence={brief ? snapshot.openEvidence : null} waived={waived} questions={questions} />

      <AssessmentsRow data={assessment} />

      <Section id="brief-status" title="Status and approval">
        {ended && <p className="text-sm font-medium">{ended}</p>}
        {!ended && ineligibleAfter && (
          <p className="text-sm">
            This customer does not meet a hard rule of this grant, so strategy work stops here. <AppLink href={withdraw}>Withdraw</AppLink> the application on its page.
          </p>
        )}
        {held && (
          <p className="text-sm font-medium text-warning">
            {held.title}. {held.why}{" "}
            {held.action && <AppLink href={fromAnotherPage(held, appHref).action!.href}>{held.action.label}</AppLink>}
          </p>
        )}
        {open && !brief && !pending && (app.stage === "eligibility_review" || app.stage === "client_information_needed") && (
          <p className="text-sm">
            {app.eligibility_decision === null ? <>Check eligibility first, on <AppLink href={appHref}>the application</AppLink>. Strategy work cannot start without a decision.</>
              : snapshot.closed ? CODE_MESSAGES.GR006
              : "Strategy work has not started. Start strategy research moves this application into strategy work and, if needed, reads the funder's documents."}
          </p>
        )}
        {open && app.stage !== "eligibility_review" && app.stage !== "client_information_needed" && snapshot.profileState !== "approved" && status !== "approved" && (
          <p className="text-sm">
            {CODE_MESSAGES.GR050} <AppLink href={`${base}/${r.id}/research`}>Open Funder research</AppLink>
          </p>
        )}
        {building && <p role="status" className="text-sm font-medium">The brief is being built. This page shows it once it is ready, and you are told.</p>}
        {failed && !building && (failed.fail_code === "cap_reached"
          ? <AiLimitNotice words={aiLimitWords(role, null, client.id)} />
          : <p className="text-sm font-medium text-warning">{FAILED[failed.fail_code ?? ""] ?? FAILED.job_failed}</p>)}
        {status === "stale" && !ended && (released ? (
          <p role="note" className="text-sm">
            {changedAfterRelease(released, brief!.stale_reason)}{" "}
            {released === "client_review" ? <AppLink href={`${appHref}/writing#send-back`}>Open Writing</AppLink> : <AppLink href={`${appHref}#ops-versions`}>Open the versions</AppLink>}
          </p>
        ) : !AFTER_RELEASE.has(app.stage) && !outside && (
          <p className="text-sm font-medium text-warning">
            This brief is out of date: {reasonWords(brief!.stale_reason ?? "its inputs changed")}.{!held && " Build it again."}
            {writing && !held && <> Once it is approved, take the new research on the <AppLink href={`${appHref}/writing`}>Writing page</AppLink>.</>}
          </p>
        ))}
        {status === "ready" && (app.stage === "strategy_in_progress" || (writing && !brief!.submitted_at && !held)) && (
          <p className="text-sm">Ready. Check each statement and its sources, record the client&apos;s confirmations, then submit it for approval.</p>
        )}
        {status === "ready" && (app.stage === "strategy_approval" || (writing && brief!.submitted_at)) && (
          <>
            <p role="status" className="text-sm font-medium">
              Submitted for approval{brief!.submitted_at ? ` on ${day(brief!.submitted_at)}` : ""}. The owners and admins are told it waits for them.
            </p>
            {open && admin ? (
              <BriefApproveForm briefId={brief!.id} allowed={state.allowed} notOffered={state.notOffered} />
            ) : (
              <p className="text-sm text-muted-foreground">An owner or admin approves it, choosing whether the work goes ahead.</p>
            )}
          </>
        )}
        {status === "approved" && brief && (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-base font-semibold">
              {brief.recommendation === "proceed" ? (writing || released ? "Approved: Proceed" : "Ready for writing") : brief.recommendation === "investigate" ? "Investigate further" : "Declined"}
            </p>
            <p className="text-muted-foreground">
              Approved by {who(brief.approved_by)}{brief.approved_at ? ` on ${day(brief.approved_at)}` : ""}{brief.recommendation_note ? `: ${brief.recommendation_note}` : "."}
            </p>
            {brief.recommendation === "investigate" && (openItems.length > 0 ? (
              <>
                <p className="font-medium">Still open</p>
                <ul aria-label="Still open" className="flex list-disc flex-col gap-0.5 pl-5">{openItems.map((t) => <li key={t} className="[overflow-wrap:anywhere]">{t}</li>)}</ul>
              </>
            ) : <p>Nothing listed is still open.{primary === "rebuild" && " Build the brief again to check the rest."}</p>)}
            {brief.recommendation === "proceed" && writing && open && !held && (
              <p>Next: open <AppLink href={`${appHref}/writing`}>Writing</AppLink>. If the research changed, take the new research there.</p>
            )}
            {brief.recommendation === "decline" && open && (
              <p>The work stops here. <AppLink href={withdraw}>Withdraw</AppLink> the application and tell the client.</p>
            )}
          </div>
        )}
        {waived && brief && <p className="text-sm font-medium text-warning">{NOT_REVIEWED}</p>}
        <p className="flex flex-wrap items-center gap-2 text-sm">
          Rule on AI-written text:{" "}
          {rule.effective !== "not_stated" && rule.stale
            ? <span className="font-medium text-warning">Recorded as {RULE_WORDS[rule.effective].label}. {rule.checking}.</span>
            : <RuleChip rule={rule.effective} />}
          <span className="text-muted-foreground">{SCOPE_WORDS[scopeOf(rule.stale ? "not_stated" : rule.effective)]}</span>
        </p>
        <p className="text-sm text-muted-foreground">{SUBMISSION}</p>
      </Section>

      {brief && (
        <BriefSections claims={claims} sectionNotes={(brief.section_notes ?? {}) as Record<string, string>} dropped={brief.dropped}
          comparables={Array.isArray(brief.awards_used) ? brief.awards_used.length : 0} retrieved={page.awardsRetrieved}
          proposed={brief.recommendation_proposed as Recommendation | null} cap={brief.recommendation_cap as Recommendation | null}
          today={page.today} timeZone={client.timezone} researchHref={`${base}/${r.id}/research`} applicationHref={appHref}
          evidenceHref={`${base}/customers/${app.workspace_id}/evidence`} programHref={r.source_key === "staff" ? `${base}/programs/grant/${r.id}` : `${base}/${r.id}`} editable={open && status === "ready"} briefId={brief.id}
          options={page.options} accepted={accepted} />
      )}

      {brief && status !== "stale" && (
        <Section id="signoffs" title="Client confirmations and review">
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            Only the client can confirm the goals, the numbers and what is missing; a grant professional reads the points listed. Each is recorded with
            who confirmed it and how. Nothing is sent to the client from here.
          </p>
          {(["objectives", "budget"] as const).map((step) => {
            const s = latest(step);
            const name = `Client confirmation of the ${step === "objectives" ? "objectives" : "budget"}`;
            return (
              <div key={step} className="flex min-w-0 flex-col gap-1.5 border-t pt-3">
                <p className="text-sm">
                  {s ? <>{step === "objectives" ? "Objectives" : "Budget"} confirmed by {s.person_name} ({s.person_role}), {day(s.recorded_at)}: {s.note}</>
                    : <span className="text-muted-foreground">{step === "objectives" ? "Objectives" : "Budget"}: not confirmed yet.</span>}
                </p>
                {signable && <Collapsible title={name} flat><SignoffForm applicationId={app.id} stepKey={step} name={name} /></Collapsible>}
              </div>
            );
          })}
          {gaps.length > 0 && (
            <div className="flex min-w-0 flex-col gap-2 border-t pt-3">
              <p className="text-sm font-medium">Missing items: fix each one, or record that the client accepts it as it is</p>
              <ul aria-label="Missing items" className="flex flex-col">
                {gaps.map((c) => {
                  const s = latest(`evidence:${c.id}`);
                  return (
                    <li key={c.id} className="flex min-w-0 flex-col gap-1 border-b py-2 last:border-b-0">
                      <p className="text-sm [overflow-wrap:anywhere]"><Termed text={c.text} terms={TERM_TOOLTIPS} /></p>
                      {s ? <p className="text-sm text-muted-foreground">Accepted by {s.person_name} ({s.person_role}), {day(s.recorded_at)}: {s.note}</p>
                        : !openGaps.has(c.id) ? <p className="text-sm text-muted-foreground">Fixed: what it asks for is now on file.</p>
                        : signable && <Collapsible title="Record that the client accepts it" label={`Accept: ${c.text}`} flat>
                          <SignoffForm applicationId={app.id} stepKey={`evidence:${c.id}`} name={`Accept: ${c.text}`} />
                        </Collapsible>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {points.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1.5 border-t pt-3">
              <p className="text-sm font-medium">Points for a grant professional</p>
              <ul aria-label="Points for a grant professional" className="flex list-disc flex-col gap-0.5 pl-5 text-sm">
                {points.map((p) => <li key={p.key}><Termed text={p.text} terms={TERM_TOOLTIPS} /></li>)}
              </ul>
              <p className="text-sm">
                {professional === "reviewed" ? "Reviewed by a grant professional." : professional === "waived" ? NOT_REVIEWED : "Not reviewed yet."}
              </p>
              {signable && professional === "none" && (
                <Collapsible title="Grant professional's review" flat>
                  <SignoffForm applicationId={app.id} stepKey="professional" name="Grant professional's review" points={points} admin={admin} />
                </Collapsible>
              )}
            </div>
          )}
        </Section>
      )}
    </div>
  );
}
