import { NotebookPen } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Details, Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, formatCount, formatDateTime, humanize } from "@/lib/format";
import { getWorkspace } from "@/lib/grants/data";
import { plainText } from "@/lib/grants/search";
import { getWriting, loadAiScope, loadBudget, loadReviewStatus } from "@/lib/grants/writer/data";
import { type SectionStatus, sectionStatus } from "@/lib/grants/writer/status";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { StartWriting } from "./start-writing";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.opportunity?.title ?? "");
  return { title: title ? `Writing: ${title}` : "Writing" };
}

// What the funder's AI rule says and what it allows here (spec §7.1, §18): words only, naming no tool or vendor.
const AI_RULE: Readonly<Record<string, string>> = {
  prohibited: "The funder does not allow AI in the application.",
  no_substantial_ai: "The funder does not allow substantial AI-written text.",
  disclosure_required: "The funder allows AI help if the application says it was used.",
  disclosure_encouraged: "The funder allows AI help and asks applicants to say it was used.",
  allowed: "The funder allows AI help.",
  not_stated: "The funder's documents we read say nothing about AI.",
};
const AI_SCOPE: Readonly<Record<string, string>> = {
  full_drafting: "Here, sections can be drafted and edited with AI help, and staff check every sentence before approval.",
  strategy_outline_review_only: "Here, AI helps only with the plan and the review. The sections are written by hand.",
};
const LIMIT_UNIT: Readonly<Record<string, string>> = { words: "words", characters: "characters", pages: "pages" };
const CHANGED = "The research changed. Take the new research to go on."; // global constraints, fixed words

// Task 13 (spec §11): where each section stands (sectionStatus), as a chip of words and tone
const STATE_TONE: Readonly<Record<SectionStatus, ChipTone>> = { "Not started": "neutral", Draft: "info", Flagged: "warning", "Over limit": "danger", Done: "success" };
const NOT_RECORDED = "No AI rule is recorded for this funder yet."; // fix round 1 (M2): the live rule, not_stated

// The Writing page (grant writer Phase 4 Task 7, spec §3, §18): the research the application is written from and its AI rule, the plan
// and its state, the sections, and the one primary action of the current step: Start writing, then Open the plan until it is confirmed;
// after that (Task 13) each section with where it stands, and the next step and primary action open the first section with a flag or a
// gap, then one over its limit, one not written yet, one the model drafted. Test data says so (TestDataNote). The writing guide
// joins at the top in Task 24. Checked in the house order: a funding client, the grant desk on its plan, an application the viewer reaches
// (row-level security on its workspace), else the house 404.
export default async function WritingPage({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  if (!found) notFound();
  const workspace = await getWorkspace(found.app.workspace_id);
  if (!workspace) notFound();
  const { app, opportunity, proposal, input, sections, current } = found;
  const supabase = await createServerSupabase();
  const ai = input ? await loadAiScope(supabase, app.id) : null; // fix round 1 (M2): the rule as the section page reads it
  const budget = proposal ? await loadBudget(supabase, app.workspace_id, proposal.id) : null; // Task 15: the budget's status
  const review = proposal ? await loadReviewStatus(supabase, app.workspace_id, proposal.id) : null; // Task 18: the latest round's status
  const openOf = (severity: string) => review?.open.filter((s) => s === severity).length ?? 0;
  const openWords = [openOf("critical") && `${formatCount(openOf("critical"))} critical`, openOf("major") && `${formatCount(openOf("major"))} major`,
                     openOf("human_judgement") && `${formatCount(openOf("human_judgement"))} for a person to judge`].filter(Boolean).join(", ");
  const base = `/clients/${client.id}/grants/applications/${app.id}`;
  const planHref = `${base}/writing/plan`;
  const sectionHref = (id: number) => `${base}/writing/sections/${id}`;
  const grant = plainText(opportunity?.title ?? "") || "this grant";
  const canStart = proposal === null && input !== null && app.stage === "strategy_approval";
  const confirmed = proposal?.plan_confirmed_at ?? null;

  let who = "";
  if (proposal?.plan_confirmed_by) {
    const team = await getClientTeam(client.id);
    who = team.find((m) => m.userId === proposal.plan_confirmed_by)?.email ?? "a former team member";
  }
  // Task 13 (the Flow): the next step names the first flagged section (AI-drafted text to start over by hand, text on earlier research, a
  // flag, a gap), then one over its limit, then one not written yet, then a draft to check
  const states = sections.map((s) => ({
    s,
    ...sectionStatus(s.current_version_id === null ? undefined : current.get(s.current_version_id),
      { inputId: proposal?.input_id ?? 0, aiAllowed: ai?.scope === "full_drafting" }),
  }));
  const target = states.find((x) => x.status === "Flagged") ?? states.find((x) => x.status === "Over limit")
    ?? states.find((x) => x.status === "Not started") ?? states.find((x) => x.status === "Draft");
  const link = (s: { id: number; title: string }) => <AppLink href={sectionHref(s.id)}>{s.title}</AppLink>;
  const writingNext = !target ? "Every section has text with nothing flagged. The budget comes next."
    : target.locked ? <>Start {link(target.s)} over by hand.</>
    : target.reason === "earlier_research" ? <>Open {link(target.s)} and take the new research.</>
    : target.reason === "flags" ? <>Fix the flagged sentences in {link(target.s)}.</>
    : target.reason === "gap" ? <>Fill in the information needed in {link(target.s)}.</>
    : target.status === "Over limit" ? <>Shorten {link(target.s)} to the funder&apos;s limit.</>
    : target.status === "Draft" ? <>Check the draft of {link(target.s)}, sentence by sentence.</>
    : "Write each section.";
  const primary = canStart ? <StartWriting clientId={client.id} applicationId={app.id} plan={planHref} />
    : proposal && !confirmed ? <Link href={planHref} className={buttonVariants()}>Open the plan</Link>
    : proposal && target ? <Link href={sectionHref(target.s.id)} className={buttonVariants()}>Open {target.s.title}</Link>
    : null;
  const next = canStart ? "Start writing." : !proposal ? null : sections.length === 0 ? "Make the application plan." : confirmed ? writingNext : "Check the plan and confirm it.";

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: base, label: "Application" }}
        title="Writing"
        intro={`Write ${workspace.company}'s application for ${grant} from the approved research, one section at a time.`}
        meta={<span>Stage: {humanize(app.stage)}</span>}
        actions={primary}
      />
      {input && <TestDataNote dataOrigin={input.data_origin} source="the grant research" />}
      {/* Task 24: the writing guide goes here */}

      {!proposal && !canStart ? (
        <EmptyState icon={NotebookPen} title="Writing has not started">
          Writing starts after the strategy brief is approved as Proceed.
        </EmptyState>
      ) : (
        <>
          <Section id="research" title="Research and AI rule">
            {input && (
              <p className="text-sm">
                The research was taken on {dayIn(input.taken_at, client.timezone)}.{" "}
                {input.superseded_at === null ? "It is the latest research for this application." : null}
              </p>
            )}
            {input?.superseded_at && <p role="note" className="rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">{CHANGED}</p>}
            {input && ai && (
              <p className="max-w-[70ch] text-sm">
                <TermTip term="AI rule" tip="What the funder's documents say about using AI to write an application. It decides what may be done here." />:{" "}
                {ai.rule === "not_stated" ? NOT_RECORDED : (AI_RULE[ai.rule] ?? NOT_RECORDED)} {AI_SCOPE[ai.scope] ?? AI_SCOPE.strategy_outline_review_only}
                {ai.rule !== input.ai_rule && <> When the research was taken: {AI_RULE[input.ai_rule] ?? AI_RULE.not_stated}</>}
              </p>
            )}
          </Section>

          <Section id="plan" title="Application plan">
            <p className="text-sm">
              {!proposal ? "Start writing to make the plan from the funder's own instructions and criteria."
                : sections.length === 0 ? "No plan yet."
                : confirmed ? `${formatCount(sections.length)} sections. Confirmed on ${formatDateTime(confirmed, client.timezone)} by ${who}.`
                : `${formatCount(sections.length)} sections. Not confirmed yet.`}
            </p>
            {next && <p className="text-sm font-medium">Next step: {next}</p>}
            {proposal && confirmed && <p className="text-sm"><AppLink href={planHref}>Open the plan</AppLink></p>}
          </Section>

          {sections.length > 0 && (
            <Section id="sections" title="Sections">
              <ul className="flex flex-col">
                {states.map(({ s, status, reason, locked, flags, gap }) => {
                  const words = s.current_version_id === null ? 0 : (current.get(s.current_version_id)?.word_count ?? 0);
                  return (
                    <li key={s.id} className="flex min-w-0 items-start justify-between gap-3 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <AppLink href={sectionHref(s.id)} className="font-medium [overflow-wrap:anywhere]">{s.title}</AppLink>
                        <p className="meta">
                          {[s.required ? null : "Optional",
                            s.limit_kind && s.limit_value ? `Up to ${formatCount(s.limit_value)} ${LIMIT_UNIT[s.limit_kind]}` : null,
                            status === "Not started" ? "Not written yet." : `${formatCount(words)} words`,
                            reason === "earlier_research" ? (locked ? "On the earlier research: start it over by hand" : "On the earlier research: take the new research")
                              : locked ? "AI-drafted text: start it over by hand" : null,
                            flags > 0 ? `${formatCount(flags)} ${flags === 1 ? "flag" : "flags"}` : null,
                            gap ? "Information needed" : null,
                            s.write_requested_at ? "Being written" : null].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <Chip tone={STATE_TONE[status]} dot>{status}</Chip>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {proposal && (
            <Section id="later" title="Budget, review and sign-offs">
              <Details items={[
                ["Budget", <>
                  {!budget ? "Not started. " : budget.budget.status === "confirmed" && budget.budget.confirmed_at
                    ? `Confirmed on ${formatDateTime(budget.budget.confirmed_at, client.timezone)}. `
                    : `Draft, ${formatCount(budget.lines.length)} ${budget.lines.length === 1 ? "line" : "lines"}. `}
                  <AppLink href={`${base}/writing/budget`}>Open the budget</AppLink>
                </>],
                ["Review", <>
                  {!review ? "Not reviewed yet. "
                    : review.status === "running" ? `Round ${review.roundNo} is running. `
                    : review.status === "failed" ? `Round ${review.roundNo} was not finished. `
                    : openWords ? `Round ${review.roundNo} done. Open: ${openWords}. `
                    : `Round ${review.roundNo} done. No critical, major or person-to-judge finding is open. `}
                  <AppLink href={`${base}/writing/review`}>Open the review</AppLink>
                </>],
                ["Sign-offs", "None yet."],
                // Task 22: the draft files and, once released, the client package
                ["Files", <>Draft files for your team. <AppLink href={`${base}/writing/approve`}>Open the files</AppLink></>]]} />
            </Section>
          )}
        </>
      )}
    </div>
  );
}
