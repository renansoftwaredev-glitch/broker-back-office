import { notFound } from "next/navigation";
import { cache } from "react";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { ApplicationActions } from "@/components/grants/application-actions";
import { AssessmentsRow } from "@/components/grants/assessments-row";
import { FindingsTable } from "@/components/grants/findings-table";
import { GuideSteps } from "@/components/grants/guide-steps";
import { type JudgementItem, JudgementPanel } from "@/components/grants/judgement-panel";
import { SourceLink } from "@/components/grants/source-line";
import { ThreeResults } from "@/components/grants/three-results";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, formatDateTime, humanize } from "@/lib/format";
import { type CheckTrigger, whatChanged } from "@/lib/grants/check-service";
import { getWorkspace, loadApplication, loadAssessment, loadGuideSnapshot } from "@/lib/grants/data";
import { NV_REASONS, type NvReason } from "@/lib/grants/eligibility";
import { guideFor } from "@/lib/grants/guide/steps";
import { httpsUrl, originWords, plainText } from "@/lib/grants/search";
import { checkedWords, closedOn, ENDED_STAGES, grantStatus, neverRechecked, readiness, type StatusInput } from "@/lib/grants/status";
import { dateWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

const getApplication = cache(async (applicationId: number, agencyId: number) => loadApplication(await createServerSupabase(), applicationId, agencyId));

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/applications/[applicationId]">) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getApplication(parseId(applicationId), client.agency_id) : null;
  return { title: found && found.app.client_id === client.id ? plainText(found.record.title) || "Grant application" : "Grant application" };
}

const DECISION: Readonly<Record<string, string>> = { eligible: "Eligible", ineligible: "Ineligible", needs_verification: "Needs verification" };
const TRIGGER: Readonly<Record<string, string>> = {
  manual: "run by a person", fact_change: "the customer's facts changed", opportunity_change: "the grant's record changed", fact_expired: "a fact expired",
  review_approved: "the grant's rules were reviewed", scheduled: "the daily re-check",
};
const ENDED = new Set<string>(ENDED_STAGES);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// One grant application (grant spec §7.1, §9.4, §9.6, §10; R1, R2, R3, F4; ruling T23-a): the grant's status, the eligibility decision and
// preparation readiness side by side, each with its own words (a closed grant says "Closed on <date>: the deadline has passed", keeps its
// decision and still offers Withdraw); what changed at the latest check; the findings with their citations and next steps; and the
// history. Check eligibility runs the check again, except on a closed grant, which is never checked again (ruling T23-c); Withdraw asks why.
// Judged by hand (Task 23b, ruling T23-e): each `other` rule's staff judgements, recorded here, confirmed or rejected by owners and admins.
// Phase 3 Task 37 (spec §11, §13): the guide leads the page, one step current, and the three assessments sit in their own row under the three
// results; the Strategy page is one link away.
// Checked in the house order: the client is a funding client, the grant
// desk is on its plan, and the application is one the viewer reaches (row-level security on its workspace: owners and admins every one of
// the client's, staff the ones assigned to them), else the house 404.
export default async function ApplicationPage({ params }: PageProps<"/clients/[clientId]/grants/applications/[applicationId]">) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getApplication(parseId(applicationId), client.agency_id);
  if (!found || found.app.client_id !== client.id) notFound();
  const workspace = await getWorkspace(found.app.workspace_id);
  if (!workspace) notFound();
  const { app, record: r, review, checks, latest, previous, events, findings, facts, changes, taskOpen, judgements } = found;
  const supabase = await createServerSupabase();
  const [team, roles, snapshot, assessment] = await Promise.all([
    getClientTeam(client.id), getMemberRoles(), loadGuideSnapshot(supabase, client.id, app.id), loadAssessment(supabase, app),
  ]);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const who = (id: string | null) => (id === null ? "The automatic re-check" : (emails.get(id) ?? "A former team member"));

  const now = new Date();
  const input = { ...r, reviewed_deadline: review?.deadline_at && review.deadline_tz ? { at: review.deadline_at, tz: review.deadline_tz } : null } as unknown as StatusInput;
  const status = grantStatus(input, now);
  const closed = closedOn(input, status, now);
  const grants = `/clients/${client.id}/grants`;
  const wsBase = `${grants}/customers/${workspace.id}`;
  const origin = originWords(r);
  const decision = (latest?.decision ?? null) as "eligible" | "ineligible" | "needs_verification" | null;
  const reasons = (latest?.reasons ?? []).filter((x): x is NvReason => (NV_REASONS as readonly string[]).includes(x));
  // each cited fact's state as the latest check read it (runCheck's facts_used)
  const checkedStates = new Map((Array.isArray(latest?.facts_used) ? latest.facts_used : []).flatMap((u) => {
    const f = u as { fact_id?: unknown; state?: unknown };
    return typeof f.fact_id === "number" && typeof f.state === "string" ? [[f.fact_id, f.state] as const] : [];
  }));
  const withdrawal = events.find((e) => e.to_stage === "withdrawn");
  const ended = !ENDED.has(app.stage)
    ? null
    : app.stage === "withdrawn"
      ? `Withdrawn${withdrawal ? ` on ${dayIn(withdrawal.at, client.timezone)}${withdrawal.note ? `: ${withdrawal.note}` : ""}` : ""}`
      : `This application has ended: ${humanize(app.stage)}.`;
  // T23-e: each `other` rule of the latest check with its judgements; recorded while the application can still change, decided by owners
  // and admins only (the database refuses anyone else too)
  const person = (id: string | null) => (id === null ? "a former team member" : (emails.get(id) ?? "a former team member"));
  const open = ended === null && !closed.closed && !workspace.archived;
  const judged = findings.filter((f) => f.kind === "other" && f.requirement_id !== null).map((f) => ({
    finding: f,
    items: judgements.filter((j) => j.requirement_id === f.requirement_id).map((j): JudgementItem => ({
      id: j.id, outcome: (j.value as { outcome?: string } | null)?.outcome === "not_met" ? "not_met" : "met", note: j.claim,
      // F-A6: a confirmed one the latest check read as out of date (the facts changed after it) says so, and a new one can be recorded
      state: j.state === "confirmed" && checkedStates.get(j.id) === "stale" ? "stale" : j.state,
      recorded: `Recorded by ${person(j.created_by)}, ${formatDateTime(j.created_at, client.timezone)}`,
      decided: j.state === "confirmed" && j.confirmed_at ? `Confirmed by ${person(j.confirmed_by)}, ${formatDateTime(j.confirmed_at, client.timezone)}: ${j.confirm_note ?? ""}`
        : j.state === "rejected" && j.rejected_at ? `Rejected by ${person(j.rejected_by)}, ${formatDateTime(j.rejected_at, client.timezone)}${j.reject_note ? `: ${j.reject_note}` : ""}` : null,
    })),
  }));
  const history = [
    ...events.map((e) => ({ key: `e${e.id}`, at: e.at, text: `${e.from_stage ? `${humanize(e.from_stage)} to ` : ""}${humanize(e.to_stage)}${e.note ? `: ${e.note}` : ""}`, by: who(e.actor) })),
    ...checks.map((c) => ({ key: `c${c.id}`, at: c.checked_at, text: `Checked: ${DECISION[c.decision] ?? c.decision} (${TRIGGER[c.trigger] ?? "re-check"})`, by: who(c.checked_by) })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: `${wsBase}/applications`, label: "Applications" }}
        title={plainText(r.title)}
        // Task 38 (spec §13.1): what the screen is for; the funder goes to the meta line
        intro={`Tracks whether ${workspace.company} may apply for this grant and what to do next to get its application ready.`}
        meta={
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            {r.funder_name && <span>{plainText(r.funder_name)}</span>}
            <span>Stage: {humanize(app.stage)}</span>
            <span>Started {dayIn(app.created_at, client.timezone)}</span>
            <AppLink href={`${grants}/${r.id}`}>Open the grant</AppLink>
            <AppLink href={`${grants}/applications/${app.id}/strategy`}>Strategy</AppLink>
          </span>
        }
      />

      <GuideSteps steps={guideFor(snapshot)} here={`${grants}/applications/${app.id}`} anchors={{ "*": "#application-actions" }} primary
        openEvidence={snapshot.brief.state === "none" ? null : snapshot.openEvidence} waived={snapshot.signoffs.professional === "waived"} />

      <Section id="results" title="Status, decision and preparation time">
        <ThreeResults
          status={status} lastVerifiedAt={r.last_verified_at} timeZone={client.timezone} closed={closed.closed} closedOn={closed.on}
          decision={decision} reasons={reasons} checked={checkedWords(latest?.checked_at ?? null, now, client.timezone, neverRechecked(app.stage, closed.closed))} ready={readiness(input, app.prep_days, now)} prepDays={app.prep_days}
        />
        {latest && previous && (
          <div className="flex flex-col gap-0.5 text-sm">
            <p>
              <span className="font-medium">What changed:</span>{" "}
              {capital(whatChanged(latest.trigger as CheckTrigger, changes.length > 0 ? { fields: changes.flatMap((c) => c.fields), detected_at: changes[0]!.detected_at, source: origin.subject } : null))}
              {previous.decision !== latest.decision ? `. The decision was ${DECISION[previous.decision] ?? previous.decision} before.` : "."}
            </p>
            {changes.filter((c) => c.fields.includes("close_date")).slice(0, 1).map((c) => (
              <p key={c.id} className="text-muted-foreground">
                Close date: {c.before_close ? dateWords(c.before_close) : "not stated"} to {c.after_close ? dateWords(c.after_close) : "not stated"}
              </p>
            ))}
          </div>
        )}
        {taskOpen && !ended && (
          <p className="text-sm text-muted-foreground">
            A task to get the missing information is open on {workspace.contact ? <AppLink href={`/clients/${client.id}/contacts/${workspace.contact.id}`}>{workspace.contact.name}</AppLink> : "the customer's primary contact"}. It is completed when the application is withdrawn.
          </p>
        )}
        <div id="application-actions" className="scroll-mt-24 border-t pt-4">
          <ApplicationActions workspaceId={workspace.id} opportunityId={r.id} applicationId={app.id} checked={latest !== null} ended={ended} closed={closed.closed} />
        </div>
      </Section>

      <AssessmentsRow data={assessment} />

      {/* the table is its own card, so the findings are a plain section rather than a card around one */}
      <section aria-labelledby="findings-heading" className="flex min-w-0 flex-col gap-2">
        <h2 id="findings-heading" className="section-title">Findings</h2>
        {latest ? (
          <>
            <p className="meta">
              Checked {formatDateTime(latest.checked_at, client.timezone)} ({TRIGGER[latest.trigger] ?? "re-check"}). Each requirement cites where the funder states it.
            </p>
            {findings.length > 0 ? (
              <FindingsTable findings={findings} facts={facts} checkedStates={checkedStates} links={{ workspace: wsBase, requirements: `${grants}/${r.id}/requirements` }} />
            ) : (
              <p className="text-sm text-muted-foreground">This check found nothing to list.</p>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Not checked yet. Check eligibility runs the first check on {workspace.company}&apos;s facts.</p>
        )}
      </section>

      {judged.length > 0 && (
        <Section id="judged" title="Judged by hand">
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            These requirements fit no standard rule, so staff judge each one against {workspace.company}&apos;s facts and say what it rests on. A
            judgement counts once an owner or admin confirms it, and the check then runs again.
            {!open && " This application can no longer change, so no judgement is recorded here."}
          </p>
          <ul className="flex flex-col" aria-label="Requirements judged by hand">
            {judged.map(({ finding: f, items }) => {
              const cite = httpsUrl(f.citation_url);
              const title = plainText(f.requirement_text);
              return (
                <li key={f.id} id={`judge-${f.requirement_id}`} aria-labelledby={`judge-${f.requirement_id}-title`} className="flex min-w-0 scroll-mt-24 flex-col gap-2 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
                  <h3 id={`judge-${f.requirement_id}-title`} className="font-medium [overflow-wrap:anywhere]">{title}</h3>
                  <p className="meta [overflow-wrap:anywhere]">
                    {f.severity === "adjustable" ? "Can be adjusted" : "Must be met"} · {cite ? <SourceLink href={cite}>{f.citation_section || "Citation"}</SourceLink> : f.citation_section || "No citation"}
                  </p>
                  <JudgementPanel applicationId={app.id} requirementId={f.requirement_id!} title={title} items={items} canRecord={open}
                    canDecide={open && canManageBilling(roles, client.agency_id)} />
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <Section id="history" title="History">
        <ul className="flex flex-col">
          {history.map((h) => (
            <li key={h.key} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
              <p className="text-sm [overflow-wrap:anywhere]">{h.text}</p>
              <p className="meta">{formatDateTime(h.at, client.timezone)} · {h.by}</p>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
