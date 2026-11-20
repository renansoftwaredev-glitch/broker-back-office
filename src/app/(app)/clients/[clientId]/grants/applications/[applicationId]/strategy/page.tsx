import { notFound } from "next/navigation";
import { cache } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { AiLimitNotice, aiLimitWords } from "@/components/grants/ai-limit-notice";
import { NEEDS_CHECKING, RuleChip } from "@/components/grants/ai-rule-panel";
import { AssessmentsRow } from "@/components/grants/assessments-row";
import { BriefApproveForm, type Recommendation } from "@/components/grants/brief-approve-form";
import { BriefSections } from "@/components/grants/brief-sections";
import { GuideSteps, NOT_REVIEWED } from "@/components/grants/guide-steps";
import { SignoffForm } from "@/components/grants/signoff-form";
import { RequestBrief, StartStrategy, SubmitBrief } from "@/components/grants/strategy-actions";
import { Termed, TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { canManageBilling, getAgencyRole, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, humanize } from "@/lib/format";
import { getWorkspace, loadAssessment, loadGuideSnapshot, loadStrategyPage, professionalOf } from "@/lib/grants/data";
import { guideFor } from "@/lib/grants/guide/steps";
import { clientQuestions, RECOMMENDATION_WORDS, TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { RULE_WORDS, SCOPE_WORDS, scopeOf } from "@/lib/grants/research/ai-rule";
import { plainText, sourceName } from "@/lib/grants/search";
import { ENDED_STAGES } from "@/lib/grants/status";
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
const RANK: readonly Recommendation[] = ["decline", "investigate", "proceed"];
const ENDED = new Set<string>(ENDED_STAGES);
const reasonWords = (reason: string) => reason.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase());
const FAILED: Readonly<Record<string, string>> = {
  inputs_changed: "The brief could not be built: its facts or research changed while it was being built. Build it again.",
  save_refused: "The brief could not be built: a statement did not fit its sources. Build it again.",
  job_failed: "The brief could not be built. Build it again.",
};

// The Strategy page of one application (spec §10, §13, §15.3, §16.1; Task 37): what to do next, the three assessments, the strategy brief's
// twelve sections with their labels and sources, the client's confirmations and the professional review, and the decision. One primary
// action per state: Start strategy research, Build the strategy brief, Submit for approval, or Approve (owners and admins). A stale brief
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

  // the state, and its one primary action
  const ended = ENDED.has(app.stage) ? `This application has ended: ${humanize(app.stage)}.` : null;
  const open = ended === null && !workspace.archived && app.eligibility_decision !== "ineligible";
  const researched = snapshot.profileState === "ready" || snapshot.profileState === "approved";
  const building = pending?.status === "building";
  const failed = pending?.status === "failed" ? pending : null;
  const status = brief?.status ?? null;
  const primary =
    !open ? null
      : app.stage === "eligibility_review" || app.stage === "client_information_needed" ? (app.eligibility_decision !== null && !snapshot.closed ? "start" : null)
      : building ? null
      : status === "ready" ? (app.stage === "strategy_in_progress" ? "submit" : admin ? "approve" : null)
      : (status === "stale" || (app.stage === "strategy_in_progress" && status !== "approved")) && snapshot.profileState === "approved" && !snapshot.closed ? "build"
      : null;

  // the approval form offers only what this brief allows (carry 7)
  const cap = (brief?.recommendation_cap ?? "decline") as Recommendation;
  const why = (rec: Recommendation) => snapshot.closed && rec !== "decline" ? "the grant is closed."
    : rec === "proceed" && brief?.test_data ? "this brief is built from test data."
    : RANK.indexOf(rec) > RANK.indexOf(cap) ? `the most this brief allows is ${RECOMMENDATION_WORDS[cap].label}.` : null;
  const choices = [...RANK].reverse();
  const allowed = choices.filter((rec) => why(rec) === null);

  // the sign-offs of this build of the brief
  const points = snapshot.professionalPoints;
  const professional = professionalOf(signoffs, points.map((p) => p.key));
  const latest = (step: string) => signoffs.find((s) => s.step_key === step && s.kind === "client_confirmed") ?? null;
  const gaps = claims.filter((c) => c.claimType === "missing_evidence" && !c.removed);
  const waived = brief?.professional_review === "waived" || (brief?.professional_review == null && professional === "waived");
  const openItems = [
    ...gaps.filter((c) => !latest(`evidence:${c.id}`)).map((c) => c.text),
    ...(!latest("objectives") ? ["The client's confirmation of the objectives"] : []),
    ...(!latest("budget") ? ["The client's confirmation of the budget"] : []),
    ...(points.length > 0 && professional === "none" ? ["A grant professional's review of the points listed"] : []),
  ];
  const questions = clientQuestions(snapshot.missingFactKeys, claims.filter((c) => c.needs === "ask_client" && !c.removed).map((c) => c.text));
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
          primary === "start" ? <StartStrategy applicationId={app.id} role={role} researched={researched} primary />
            : primary === "build" ? <RequestBrief applicationId={app.id} role={role} primary />
            : primary === "submit" && brief ? <SubmitBrief briefId={brief.id} />
            : undefined
        }
      />
      <TestDataNote dataOrigin={r.data_origin} source={sourceName(r.source_key)} />

      <GuideSteps steps={guideFor(snapshot)} here={here} anchors={{ ask_client: "#signoffs", professional: "#signoffs", "*": "#brief-status" }} primary={false}
        openEvidence={brief ? snapshot.openEvidence : null} waived={waived} questions={questions} />

      <AssessmentsRow data={assessment} />

      <Section id="brief-status" title="Status and approval">
        {ended && <p className="text-sm font-medium">{ended}</p>}
        {!ended && app.eligibility_decision === "ineligible" && (
          <p className="text-sm">
            This customer does not meet a hard rule of this grant, so strategy work stops here. <AppLink href={withdraw}>Withdraw</AppLink> the application on its page.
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
        {status === "stale" && (
          <p className="text-sm font-medium text-warning">This brief is out of date: {reasonWords(brief!.stale_reason ?? "its inputs changed")}. Build it again.</p>
        )}
        {status === "ready" && app.stage === "strategy_in_progress" && (
          <p className="text-sm">Ready. Check each statement and its sources, record the client&apos;s confirmations, then submit it for approval.</p>
        )}
        {status === "ready" && app.stage === "strategy_approval" && (
          <>
            <p role="status" className="text-sm font-medium">
              Submitted for approval{brief!.submitted_at ? ` on ${day(brief!.submitted_at)}` : ""}. The owners and admins are told it waits for them.
            </p>
            {open && admin ? (
              <BriefApproveForm briefId={brief!.id} allowed={allowed} notOffered={choices.flatMap((rec) => { const w = why(rec); return w ? [{ recommendation: rec, why: w }] : []; })} />
            ) : (
              <p className="text-sm text-muted-foreground">An owner or admin approves it, choosing whether the work goes ahead.</p>
            )}
          </>
        )}
        {status === "approved" && brief && (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-base font-semibold">
              {brief.recommendation === "proceed" ? "Ready for writing" : brief.recommendation === "investigate" ? "Investigate further" : "Declined"}
            </p>
            <p className="text-muted-foreground">
              Approved by {who(brief.approved_by)}{brief.approved_at ? ` on ${day(brief.approved_at)}` : ""}{brief.recommendation_note ? `: ${brief.recommendation_note}` : "."}
            </p>
            {brief.recommendation === "investigate" && (openItems.length > 0 ? (
              <>
                <p className="font-medium">Still open</p>
                <ul aria-label="Still open" className="flex list-disc flex-col gap-0.5 pl-5">{openItems.map((t) => <li key={t} className="[overflow-wrap:anywhere]">{t}</li>)}</ul>
              </>
            ) : <p>Nothing listed is still open. Build the brief again to check the rest.</p>)}
            {brief.recommendation === "decline" && open && (
              <p>The work stops here. <AppLink href={withdraw}>Withdraw</AppLink> the application and tell the client.</p>
            )}
          </div>
        )}
        {waived && brief && <p className="text-sm font-medium text-warning">{NOT_REVIEWED}</p>}
        <p className="flex flex-wrap items-center gap-2 text-sm">
          Rule on AI-written text:{" "}
          {rule.effective !== "not_stated" && rule.stale
            ? <><TermTip term={RULE_WORDS[rule.effective].label} tip={RULE_WORDS[rule.effective].tip} tone="warning" /> <span className="font-medium text-warning">{NEEDS_CHECKING}.</span></>
            : <RuleChip rule={rule.effective} />}
          <span className="text-muted-foreground">{SCOPE_WORDS[scopeOf(rule.stale ? "not_stated" : rule.effective)]}</span>
        </p>
        <p className="text-sm text-muted-foreground">{SUBMISSION}</p>
      </Section>

      {brief && (
        <BriefSections claims={claims} sectionNotes={(brief.section_notes ?? {}) as Record<string, string>} dropped={brief.dropped}
          comparables={Array.isArray(brief.awards_used) ? brief.awards_used.length : 0} retrieved={page.awardsRetrieved}
          proposed={brief.recommendation_proposed as Recommendation | null} cap={brief.recommendation_cap as Recommendation | null}
          today={page.today} timeZone={client.timezone} awardsHref={`${base}/${r.id}/research#award-records`} editable={open && status === "ready"} briefId={brief.id}
          options={page.options} />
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
